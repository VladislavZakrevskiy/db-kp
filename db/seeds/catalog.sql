-- Only installed with the synthetic clinic. No catalog data in a blank database.
UPDATE staff SET catalog_manage=true WHERE id=pg_temp.key('staff',3) AND role='admin';

INSERT INTO medical_service(code,display_name,kind,description,preparation,min_age,max_age,requires_referral) VALUES
 ('INITIAL','Первичная консультация','consultation','Первый визит к терапевту.','Возьмите результаты предыдущих исследований, если они есть.',18,0,false),
 ('FOLLOWUP','Повторная консультация','consultation','Обсудить результаты и дальнейшие действия.','',18,0,false),
 ('CHILD','Консультация для ребёнка','consultation','Плановый приём ребёнка с представителем.','Возьмите документы ребёнка и представителя.',0,17,false),
 ('THERAPY','Процедура по назначению','procedure','Один визит из курса процедур.','Следуйте указаниям врача в карточке курса.',0,0,true);

INSERT INTO service_price(service_id,price_kopecks,currency,duration_minutes,valid_from)
 SELECT m.id,p.amount,'RUB',p.minutes,current_date FROM medical_service m
 JOIN (VALUES ('INITIAL',250000,45),('FOLLOWUP',180000,30),('CHILD',220000,45),('THERAPY',90000,15))
 p(code,amount,minutes) USING(code);

INSERT INTO doctor_service(doctor_id,service_id,valid_from)
 SELECT pg_temp.key('staff',d),m.id,current_date FROM medical_service m CROSS JOIN (VALUES(2),(4)) AS doctors(d)
 WHERE (m.code='CHILD' AND d=4) OR (m.code<>'CHILD' AND d=2);
