-- One-time conversion of the migration ledger. Only exact releases are equivalent.
-- Fingerprint: SHA-256 of sorted filename:checksum lines, without a final newline.
DO $$
DECLARE
    checkpoint integer;
    fingerprint text;
BEGIN
    SELECT encode(sha256(convert_to(string_agg(name || ':' || coalesce(checksum, ''), E'\n' ORDER BY name), 'UTF8')), 'hex')
    INTO fingerprint
    FROM mis_schema_migration
    WHERE name NOT LIKE 'seed:%';

    checkpoint := CASE fingerprint
        WHEN 'ecdd738c02e9ce715696158382e98b4fe0fb446d49f3a0a68897c707a175d92e' THEN 6 -- 021
        WHEN 'b1e66406aa184f7b2e54ef9411eaa803fbd397a35e1903d2d6cc2dfc3f6548ea' THEN 7 -- 025
        WHEN 'd442024d6acc217233218e5b834864a28e081a7cabb14530d3c22b3ab6b326e1' THEN 8 -- 028
        WHEN '0d9ef96521a1e21008886f2396c8c9a329d9e62e40a31aeb9785bbb7ef72bc14' THEN 9 -- 029
        WHEN '1b9657ddf67b60611051738071d7786354c40301eabcd47fb93d09e65f62acb8' THEN 10 -- 030
        WHEN '457486c23f74c89e0ec58ba87db40029b01fc42a820f90d6efb2ce91e57f5998' THEN 11 -- 031
        WHEN '03206648f4352307fc5b0e9d9d2478e1d2ad008d404baf260b6877c61f23190d' THEN 11 -- 032
    END;
    IF checkpoint IS NULL THEN
        RAISE EXCEPTION 'Unknown legacy migrations or checksum mismatch. Upgrade to the original 032 release first.';
    END IF;

    -- Earlier releases allowed the runtime to allocate event IDs directly.
    REVOKE USAGE, SELECT ON SEQUENCE public.appointment_event_id_seq FROM mis_app;

    DELETE FROM mis_schema_migration WHERE name NOT LIKE 'seed:%';
    INSERT INTO mis_schema_migration (name, checksum)
    SELECT name, checksum FROM (VALUES
        ('001_clinic.sql', '374fb234a99195ab4a97efa9e0cce760e15ff3e71a97e7c921528a15f6558de1'),
        ('002_appointment_history.sql', 'e25c718835ff5e1bdc15ffdda43d80f6a1c33f05e2526104b737652686ad02d5'),
        ('003_workload.sql', '085054dd97bf4bf2b938b263179a1c40066d32c68e84c52b47e239c154fa94a6'),
        ('004_monthly_marts.sql', '2b6c098bd98fe957831bf78145106571d29b796a28997e32f8d76d06d390f608'),
        ('005_dashboards.sql', '8864eddba1cf3c8920cdbc4b8925f04b9dcba3f34a37bc4fd26a4693afe5ef9b'),
        ('006_publication.sql', '860b2a85999f9229eaf3156a91896b10e1af18f86de4351c06b5d99969d5fc21'),
        ('007_patient_portal.sql', 'a3f48b46bdd8825e3008121d0e90537a0c0fdcf6e2dcb03cd4fc92b72a5b40fd'),
        ('008_service_catalog.sql', 'cd6f924ea01f7b0f2824ade6a5fbe45b31098d84c7464babfbb680efc6127ec0'),
        ('009_treatment_courses.sql', 'fd47ed802e99056d38b35dfcec074b8ecb78cb45e855a641706b245e03783fbe'),
        ('010_family_access.sql', '5eb400471cbcb92b62d99b69f5914acba8543eab3e1bcca402d2ab4b68e345f4'),
        ('011_service_analytics.sql', '166a99bbdcddfbd9268e0ea03db7747c361cb1b962bebf5c37ba12a3ccf07b3a')
    ) AS baseline(name, checksum)
    WHERE left(name, 3)::integer <= checkpoint;
END $$;
