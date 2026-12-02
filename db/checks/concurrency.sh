#!/usr/bin/env bash
source "$(dirname "$0")/../common.sh"
: "${MIS_TEST_DB:?isolated verification database required}"
sql -q -f - <<'SQL'
CREATE FUNCTION test_booking(doc text,pat text,minute_offset int) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE s schedule; a uuid;
BEGIN SELECT sh.* INTO STRICT s FROM schedule sh JOIN staff d ON d.id=sh.doctor_id WHERE d.login=doc AND (sh.starts_at AT TIME ZONE 'Europe/Moscow')::date=(now() AT TIME ZONE 'Europe/Moscow')::date+7;
 INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
 VALUES((SELECT id FROM patient WHERE identity_ref=pat),s.doctor_id,s.id,s.starts_at+minute_offset*interval '1 minute',s.starts_at+(minute_offset+30)*interval '1 minute',
 'BOOKED',(SELECT id FROM staff WHERE login='registrar'),gen_random_uuid(),'concurrency') RETURNING id INTO a;
 INSERT INTO audit_entry(action,entity_type,entity_id,actor_id,outcome) VALUES('CreateAppointment','appointment',a,(SELECT id FROM staff WHERE login='registrar'),'SUCCESS'); RETURN a;
END $$;
CREATE FUNCTION test_move(old_minute int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE a uuid;
BEGIN
 UPDATE appointment b SET starts_at=s.starts_at+interval '2 hours',ends_at=s.starts_at+interval '2 hours 30 minutes',version=b.version+1
 FROM schedule s WHERE b.schedule_id=s.id AND b.request_hash='concurrency' AND b.starts_at=s.starts_at+old_minute*interval '1 minute' RETURNING b.id INTO STRICT a;
 INSERT INTO audit_entry(action,entity_type,entity_id,outcome) VALUES('RescheduleAppointment','appointment',a,'SUCCESS');
END $$;
SQL
for mode in doctor patient move; do
 case $mode in
 doctor) first="test_booking('doctor','DEMO-1',0)"; second="test_booking('doctor','DEMO-2',0)"; rule=doctor;;
 patient) first="test_booking('doctor','DEMO-1',60)"; second="test_booking('doctor2','DEMO-1',60)"; rule=patient;;
 move) first='test_move(0)'; second='test_move(60)'; rule='(doctor|patient)';;
 esac
 coproc WRITER { sql -qAt -f -; }
 in_fd=${WRITER[1]} out_fd=${WRITER[0]} writer_pid=$WRITER_PID
 printf "BEGIN; SELECT %s; SELECT 'held';\n" "$first" >&"$in_fd"
 while IFS= read -r -u "$out_fd" answer && [[ $answer != held ]]; do :; done
 [[ $answer == held ]]
 local_log=$(mktemp)
 PGAPPNAME=mis_verify_contender sql -qAt -v VERBOSITY=verbose -c "SELECT $second" >"$local_log" 2>&1 & contender=$!
 sql -q -c "DO \$\$ BEGIN FOR i IN 1..300 LOOP IF EXISTS(SELECT FROM pg_stat_activity WHERE datname=current_database() AND application_name='mis_verify_contender' AND wait_event_type='Lock') THEN RETURN; END IF; PERFORM pg_stat_clear_snapshot(); PERFORM pg_sleep(.02); END LOOP; RAISE EXCEPTION 'contender never waited'; END \$\$"
 printf 'COMMIT;\n\\q\n' >&"$in_fd"; wait "$writer_pid"
 if wait "$contender"; then echo 'both bookings succeeded' >&2; exit 1; fi
 grep -Eq "23P01.*appointment_${rule}_overlap" "$local_log" || { cat "$local_log"; exit 1; }; rm "$local_log"
 printf 'Session B waited on A, %s: %s committed; %s rejected (23P01).\n' "$mode" "$first" "$second"
done
sql -q -f - <<'SQL'
SELECT test_booking('doctor','DEMO-1',90);
DO $$ DECLARE a appointment; BEGIN
 SELECT b.* INTO STRICT a FROM appointment b JOIN schedule s ON s.id=b.schedule_id WHERE b.request_hash='concurrency' AND b.starts_at=s.starts_at+interval '60 minutes';
 IF a.version<>1 OR (SELECT count(*) FROM audit_entry WHERE action='RescheduleAppointment')<>1 THEN RAISE EXCEPTION 'concurrent reschedule did not preserve losing booking'; END IF;
 BEGIN
  INSERT INTO audit_entry(action,entity_type,entity_id,outcome) VALUES('RescheduleAppointment','appointment',a.id,'SUCCESS');
  UPDATE appointment SET starts_at=starts_at+interval '60 minutes',ends_at=ends_at+interval '60 minutes',version=version+1 WHERE id=a.id;
  RAISE EXCEPTION 'conflicting move succeeded';
 EXCEPTION WHEN exclusion_violation THEN NULL; END;
 IF NOT EXISTS(SELECT FROM appointment WHERE id=a.id AND starts_at=a.starts_at AND version=a.version) OR EXISTS(SELECT FROM audit_entry WHERE entity_id=a.id AND action='RescheduleAppointment') THEN RAISE EXCEPTION 'partial reschedule'; END IF;
 BEGIN
  INSERT INTO encounter(appointment_id,responsible_doctor_id,opened_at) VALUES(a.id,a.doctor_id,now());
  UPDATE appointment SET status='IN_PROGRESS',version=version+1 WHERE id=a.id;
  INSERT INTO audit_entry(action,entity_type,outcome) VALUES(NULL,'appointment','SUCCESS');
 EXCEPTION WHEN not_null_violation THEN NULL; END;
 IF EXISTS(SELECT FROM encounter WHERE appointment_id=a.id) OR NOT EXISTS(SELECT FROM appointment WHERE id=a.id AND status='BOOKED' AND version=a.version) THEN RAISE EXCEPTION 'audit failure did not roll back start'; END IF;
 IF (SELECT count(*) FROM appointment WHERE request_hash='concurrency')<>3 OR (SELECT count(*) FROM audit_entry z JOIN appointment b ON b.id=z.entity_id WHERE b.request_hash='concurrency' AND z.action='CreateAppointment')<>3 THEN RAISE EXCEPTION 'incorrect winners or success audit'; END IF;
END $$;
SQL
