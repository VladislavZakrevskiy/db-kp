CREATE OR REPLACE FUNCTION pg_temp.check_that(ok boolean, msg text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'check failed: %', msg;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.reject(stmt text, expected text, rule text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  con text;
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS con = CONSTRAINT_NAME;
    IF SQLSTATE <> expected OR (rule IS NOT NULL AND con <> rule) THEN
      RAISE EXCEPTION 'expected %/%, got %/%: %', expected, rule, SQLSTATE, con, stmt;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'accepted forbidden command: %', stmt;
END $$;
