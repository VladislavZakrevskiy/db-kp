-- Each row authorizes one target, never the entire chart. No historical backfill.
CREATE TABLE public.patient_publication (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 patient_id uuid NOT NULL REFERENCES public.patient,
 doctor_id uuid NOT NULL REFERENCES public.staff,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 record_id uuid UNIQUE REFERENCES public.record_version,
 prescription_id uuid UNIQUE REFERENCES public.prescription,
 referral_id uuid UNIQUE REFERENCES public.referral,
 order_version integer CHECK (order_version > 0),
 result_id uuid,
 review_version integer,
 FOREIGN KEY (result_id,review_version) REFERENCES public.result_review(result_id,version) MATCH FULL,
 UNIQUE (result_id,review_version),
 CHECK (num_nonnulls(record_id,prescription_id,referral_id,result_id)=1),
 CHECK ((order_version IS NOT NULL) = (prescription_id IS NOT NULL OR referral_id IS NOT NULL))
);

CREATE INDEX patient_publication_recent_idx ON public.patient_publication(patient_id,published_at DESC);
CREATE TRIGGER patient_publication_immutable BEFORE UPDATE OR DELETE ON public.patient_publication
 FOR EACH ROW EXECUTE FUNCTION public.reject_history_change();
REVOKE ALL ON public.patient_publication FROM PUBLIC, mis_app;
GRANT SELECT, INSERT ON public.patient_publication TO mis_app;
