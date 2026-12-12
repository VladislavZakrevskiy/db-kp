ALTER TABLE public.staff ADD COLUMN catalog_manage boolean NOT NULL DEFAULT false;
REVOKE INSERT ON public.staff FROM mis_app;
GRANT INSERT(id,full_name,specialty,login,password_hash,role,active,version,public_key) ON public.staff TO mis_app;

-- Existing demo clinics retain their designated catalog administrator.
UPDATE public.staff SET catalog_manage=true
 WHERE id=md5('staff:3')::uuid AND login='admin' AND role='admin'
 AND EXISTS (SELECT FROM public.mis_schema_migration WHERE name='seed:demo');

-- A later promotion must not revive the privileges of an earlier appointment.
CREATE FUNCTION public.clear_catalog_permission() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 NEW.catalog_manage := false;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.clear_catalog_permission() FROM PUBLIC;
CREATE TRIGGER staff_catalog_permission BEFORE UPDATE OF role,active ON public.staff
 FOR EACH ROW WHEN (NEW.role<>'admin' OR NOT NEW.active)
 EXECUTE FUNCTION public.clear_catalog_permission();

CREATE TABLE public.medical_service (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL UNIQUE CHECK (code ~ '^[A-Za-z0-9_-]+$'),
 display_name text NOT NULL CHECK (btrim(display_name)<>''), kind text NOT NULL CHECK (btrim(kind)<>''),
 description text NOT NULL DEFAULT '', preparation text NOT NULL DEFAULT '',
 min_age integer NOT NULL DEFAULT 0 CHECK (min_age>=0), max_age integer NOT NULL DEFAULT 0 CHECK (max_age=0 OR max_age>=min_age),
 requires_referral boolean NOT NULL DEFAULT false, active boolean NOT NULL DEFAULT true,
 version integer NOT NULL DEFAULT 1 CHECK (version>0)
);
CREATE TABLE public.service_price (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), service_id uuid NOT NULL REFERENCES public.medical_service,
 price_kopecks bigint NOT NULL CHECK (price_kopecks>=0), currency text NOT NULL CHECK (currency='RUB'),
 duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 15 AND 1440 AND duration_minutes%15=0),
 valid_from date NOT NULL, valid_to date CHECK (valid_to>valid_from), superseded boolean NOT NULL DEFAULT false,
 EXCLUDE USING gist(service_id WITH =, daterange(valid_from,valid_to,'[)') WITH &&) WHERE (NOT superseded)
);
CREATE TABLE public.doctor_service (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), doctor_id uuid NOT NULL REFERENCES public.staff,
 service_id uuid NOT NULL REFERENCES public.medical_service, valid_from date NOT NULL, valid_to date CHECK (valid_to>valid_from),
 revoked boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 1 CHECK (version>0),
 EXCLUDE USING gist(service_id WITH =, doctor_id WITH =, daterange(valid_from,valid_to,'[)') WITH &&) WHERE (NOT revoked)
);
GRANT SELECT, INSERT ON public.medical_service, public.service_price, public.doctor_service TO mis_app;
GRANT UPDATE(display_name,kind,description,preparation,min_age,max_age,requires_referral,active,version) ON public.medical_service TO mis_app;
GRANT UPDATE(valid_to,superseded) ON public.service_price TO mis_app;
GRANT UPDATE(valid_from,valid_to,revoked,version) ON public.doctor_service TO mis_app;
