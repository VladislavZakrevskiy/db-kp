CREATE TEMP TABLE migration_versions (
    name text PRIMARY KEY,
    original text,
    previous text[],
    current_hash text
) ON COMMIT DROP;

INSERT INTO migration_versions VALUES
    ('001_clinic.sql',
     '374fb234a99195ab4a97efa9e0cce760e15ff3e71a97e7c921528a15f6558de1', ARRAY['a802736fc1bb340adcf54228d7fcaa3ffc1c776b30f359e51aa9dd62bff1c0c6'],
     '0597b417d37ad077cb6d9a7c605a7d4e23afe31f22f211435e4c583c0075d2df'),
    ('002_appointment_history.sql',
     'e25c718835ff5e1bdc15ffdda43d80f6a1c33f05e2526104b737652686ad02d5', ARRAY['803ee8b957508f465437d04aa10954ecb6b9c942bd77e2b6b4f314b9c56e28fb'],
     '029a26e8d4c99814af2f16c7e078b2dfc23d975058bd2a98c70e42b9622a92f5'),
    ('003_workload.sql',
     '085054dd97bf4bf2b938b263179a1c40066d32c68e84c52b47e239c154fa94a6', NULL,
     '2a043ebe3b26b63d971773022b751da2b06cebe913e344a738373c070bec1491'),
    ('004_monthly_marts.sql',
     '2b6c098bd98fe957831bf78145106571d29b796a28997e32f8d76d06d390f608', ARRAY['b9bc17b0d6910038474baa3093a8255083d613cc2f47dbaacbb7a052d2822e1b', '142763fac8e7dba27716da0e167d8d961b9388ceed865fdcbd260d97c4942335'],
     '5a398eb4b577a36e455d9f424b1da228ed185d20356b7e25c80e7cb07ae7bd30'),
    ('005_dashboards.sql',
     '8864eddba1cf3c8920cdbc4b8925f04b9dcba3f34a37bc4fd26a4693afe5ef9b', NULL,
     '7ea02a7f486bb2265c07525ac39f51c3993b51354b1681c5c15b212ab48c202b'),
    ('006_publication.sql',
     '860b2a85999f9229eaf3156a91896b10e1af18f86de4351c06b5d99969d5fc21', ARRAY['5c25b39a7399faf3be048841bbd5ff24466acab3ce7320cc42ea0d3b246aae78', '104e2d4283ca56a6b7a033674d4a6768c3983b3130def199963b63e38c40ddf9'],
     'e6bb99915054a23dd68c011631bd3f9e83f55d0d186f96531410cd69574b1643'),
    ('007_patient_portal.sql',
     'a3f48b46bdd8825e3008121d0e90537a0c0fdcf6e2dcb03cd4fc92b72a5b40fd', ARRAY['7e08dde222db5cf9ac85257590d0c90fd5ea89436cb5a193829d960bb1e4922d', '385b160ef97d574a45e1a10be3ceb87099ca3afed2b6f5e50175c5b38b119450'],
     '610b48835c0bfd3effdc747d229cce498c54a49095707b1538319a70e4772760'),
    ('008_service_catalog.sql',
     'cd6f924ea01f7b0f2824ade6a5fbe45b31098d84c7464babfbb680efc6127ec0', ARRAY['3fb66ef52fbfd06add4b17461c8b7f878884958719a6be2325f862fb083a604e'],
     'f9832374b88432d1be4b5d40a3861eddfbb4782ec8e6fbf63de5ceff82524996'),
    ('009_treatment_courses.sql',
     'fd47ed802e99056d38b35dfcec074b8ecb78cb45e855a641706b245e03783fbe', NULL,
     '7b702b7ee22b8131d90592944a289f4d3868c56e2ee867ec8f7388c942d88eef'),
    ('010_family_access.sql',
     '5eb400471cbcb92b62d99b69f5914acba8543eab3e1bcca402d2ab4b68e345f4', ARRAY['bc6f430911314a1ab102229fb419b98ee6833b813878fa0058f682f7cd78bf46'],
     'dab34f9ee6440d7fddc31990f3bc7225461c8b3b6701d96b4831679e54ee2671'),
    ('011_service_analytics.sql',
     '166a99bbdcddfbd9268e0ea03db7747c361cb1b962bebf5c37ba12a3ccf07b3a', NULL,
     'a0e4784678baf9aa409a163c396957b9e725f4a4cd9ec1f109b3412e0aaef6c7');

DO $$
DECLARE
    checkpoint integer;
    fingerprint text;
BEGIN
    IF NOT EXISTS (SELECT FROM mis_schema_migration WHERE name = '001_schema.sql') THEN
        RETURN;
    END IF;

    SELECT encode(sha256(convert_to(string_agg(name || ':' || coalesce(checksum, ''), E'\n' ORDER BY name), 'UTF8')), 'hex')
    INTO fingerprint
    FROM mis_schema_migration
    WHERE name NOT LIKE 'seed:%';

    checkpoint := CASE fingerprint
        WHEN 'ecdd738c02e9ce715696158382e98b4fe0fb446d49f3a0a68897c707a175d92e' THEN 6
        WHEN 'b1e66406aa184f7b2e54ef9411eaa803fbd397a35e1903d2d6cc2dfc3f6548ea' THEN 7
        WHEN 'd442024d6acc217233218e5b834864a28e081a7cabb14530d3c22b3ab6b326e1' THEN 8
        WHEN '0d9ef96521a1e21008886f2396c8c9a329d9e62e40a31aeb9785bbb7ef72bc14' THEN 9
        WHEN '1b9657ddf67b60611051738071d7786354c40301eabcd47fb93d09e65f62acb8' THEN 10
        WHEN '457486c23f74c89e0ec58ba87db40029b01fc42a820f90d6efb2ce91e57f5998' THEN 11
        WHEN '03206648f4352307fc5b0e9d9d2478e1d2ad008d404baf260b6877c61f23190d' THEN 11
    END;
    IF checkpoint IS NULL THEN
        RAISE EXCEPTION 'Unknown legacy migrations or checksum mismatch. Upgrade to the original 032 release first.';
    END IF;

    REVOKE USAGE, SELECT ON SEQUENCE public.appointment_event_id_seq FROM mis_app;

    DELETE FROM mis_schema_migration WHERE name NOT LIKE 'seed:%';
    INSERT INTO mis_schema_migration (name, checksum)
    SELECT name, original FROM migration_versions
    WHERE left(name, 3)::integer <= checkpoint;
END $$;

SELECT to_regclass('bi_publish.capacity_monthly') IS NOT NULL AS old_marts,
       to_regclass('public.audit_entry') IS NOT NULL AS old_schema,
       to_regclass('public.portal_session') IS NOT NULL AS has_portal,
       to_regclass('public.patient_representative') IS NOT NULL AS has_family,
       EXISTS (SELECT FROM mis_schema_migration WHERE name='006_publication.sql') AS has_snapshot
\gset
\if :old_schema
\if :has_portal
CREATE TABLE public.portal_ticket (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES public.portal_account,
    session_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('link', 'representation')),
    expires_at timestamptz NOT NULL
);

GRANT SELECT, INSERT ON public.portal_ticket TO mis_app;

INSERT INTO public.portal_ticket(id, account_id, session_id, kind, expires_at)
SELECT e.id, e.actor_account_id, e.entity_id, CASE e.action WHEN 'CreateLinkTicket' THEN 'link' ELSE 'representation' END,
       e.event_at + interval '10 minutes'
FROM public.audit_entry e
WHERE e.entity_type='portal_session' AND e.outcome='SUCCESS'
  AND e.action IN ('CreateLinkTicket', 'CreateRepresentationTicket');

ALTER TABLE public.portal_challenge ADD COLUMN issued_by uuid REFERENCES public.staff;
UPDATE public.portal_challenge c SET issued_by=e.actor_id
FROM public.audit_entry e WHERE e.entity_id=c.id AND e.entity_type='portal_challenge'
  AND e.action='IssuePortalCode' AND e.outcome='SUCCESS';
\endif
\if :has_family
ALTER TABLE public.patient_representative
    DROP CONSTRAINT patient_representative_ticket_id_fkey,
    ADD FOREIGN KEY (ticket_id) REFERENCES public.portal_ticket;
\endif
DROP TABLE public.audit_entry;
\endif

\if :old_marts
SELECT EXISTS (
    SELECT FROM pg_roles WHERE rolname='bi_bridge' AND has_table_privilege(oid, 'bi_publish.snapshot', 'SELECT')
) AS bridge_access \gset
DROP VIEW bi_publish.snapshot;
ALTER TABLE bi_publish.snapshot_run DROP COLUMN capacity_rows, DROP COLUMN booking_rows;
DROP TABLE bi_publish.capacity_monthly, bi_publish.booking_monthly;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM bi_publish.clinic_monthly_legacy) THEN
        DROP TABLE bi_publish.clinic_monthly_legacy;
    ELSE
        RAISE NOTICE 'Preserved nonempty bi_publish.clinic_monthly_legacy';
    END IF;
END $$;
\if :has_snapshot
\ir migrations/006_publication.sql
\if :bridge_access
GRANT SELECT ON bi_publish.snapshot TO bi_bridge;
\endif
\endif
\endif
