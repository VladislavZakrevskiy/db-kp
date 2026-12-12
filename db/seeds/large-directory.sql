CREATE TEMP TABLE seed_doctors (
    n int PRIMARY KEY,
    doctor_id uuid NOT NULL,
    specialty text NOT NULL
) ON COMMIT DROP;

INSERT INTO seed_doctors(n, doctor_id, specialty)
SELECT n, pg_temp.seed_id('large-doctor', n),
       (ARRAY['Терапия', 'Кардиология', 'Неврология', 'Офтальмология', 'Оториноларингология', 'Педиатрия'])
           [1 + (n - 1) % 6]
FROM generate_series(1, 18) AS g(n);

INSERT INTO staff(id, public_key, full_name, specialty, login, password_hash, role)
SELECT d.doctor_id, pg_temp.seed_id('large-public-key', d.n), names.full_name, d.specialty,
       'large_doc_' || lpad(d.n::text, 2, '0'), crypt(:'demo_password', gen_salt('bf', 10)), 'doctor'
FROM seed_doctors d
JOIN unnest(ARRAY[
    'Калинина Ольга Андреевна', 'Мельников Антон Игоревич', 'Гордеева Инна Павловна',
    'Рябов Кирилл Денисович', 'Лукина Дарья Олеговна', 'Орлова Наталья Борисовна',
    'Пахомов Илья Романович', 'Крылова Марина Евгеньевна', 'Беляев Сергей Витальевич',
    'Синицына Вера Максимовна', 'Морозов Алексей Петрович', 'Ершов Николай Сергеевич',
    'Сафонова Татьяна Ильинична', 'Лазарев Андрей Викторович', 'Боброва Ирина Дмитриевна',
    'Тихонова Елена Аркадьевна', 'Котов Михаил Валерьевич', 'Демидова Ксения Леонидовна'
]) WITH ORDINALITY AS names(full_name, n) USING (n);

CREATE TEMP TABLE seed_patients (
    n int PRIMARY KEY,
    patient_id uuid NOT NULL
) ON COMMIT DROP;

INSERT INTO seed_patients(n, patient_id)
SELECT n, pg_temp.seed_id('large-patient', n) FROM generate_series(1, 26000) AS g(n);

-- Draw birthdays from (oldest, youngest] so the age limits hold across leap years.
WITH cohorts(first_n, last_n, oldest, youngest, minor) AS (
    VALUES (1, 22000, (current_date - interval '85 years')::date, (current_date - interval '23 years')::date, false),
           (22001, 26000, (current_date - interval '16 years')::date, (current_date - interval '5 years')::date, true)
), surnames AS (
    SELECT ARRAY[
        'Агапов','Андреев','Баранов','Белов','Богданов','Быков','Васильев','Виноградов',
        'Власов','Волков','Воробьёв','Гаврилов','Голубев','Гончаров','Громов','Давыдов',
        'Данилов','Дроздов','Егоров','Ефимов','Жуков','Зайцев','Захаров','Зимин',
        'Иванов','Исаев','Казаков','Карпов','Киселёв','Ковалёв','Козлов','Комаров',
        'Королёв','Кузнецов','Лебедев','Логинов','Макаров','Маслов','Медведев','Миронов',
        'Назаров','Никитин','Новиков','Осипов','Павлов','Петров','Полуэктов','Поляков',
        'Попов','Романов','Савельев','Семёнов','Сидоров','Смирнов','Соколов','Соловьёв',
        'Степанов','Тарасов','Фёдоров','Фомин','Хохлов','Чернов','Шестаков','Яковлев'
    ] AS family
), names(female, given, patronymic) AS (
    VALUES (false,
        ARRAY['Александр','Алексей','Андрей','Антон','Артём','Борис','Вадим','Виктор','Владимир','Глеб','Даниил','Денис',
              'Дмитрий','Евгений','Иван','Игорь','Илья','Кирилл','Максим','Михаил','Николай','Олег','Павел','Сергей'],
        ARRAY['Александрович','Алексеевич','Андреевич','Антонович','Борисович','Васильевич','Викторович','Владимирович',
              'Григорьевич','Денисович','Дмитриевич','Евгеньевич','Иванович','Игоревич','Ильич','Леонидович',
              'Максимович','Михайлович','Николаевич','Олегович','Павлович','Петрович','Романович','Сергеевич']),
           (true,
        ARRAY['Александра','Алёна','Алиса','Анастасия','Анна','Валерия','Вера','Виктория','Галина','Дарья','Евгения','Екатерина',
              'Елена','Ирина','Ксения','Людмила','Марина','Мария','Наталья','Ольга','Полина','Светлана','Татьяна','Юлия'],
        ARRAY['Александровна','Алексеевна','Андреевна','Антоновна','Борисовна','Васильевна','Викторовна','Владимировна',
              'Григорьевна','Денисовна','Дмитриевна','Евгеньевна','Ивановна','Игоревна','Ильинична','Леонидовна',
              'Максимовна','Михайловна','Николаевна','Олеговна','Павловна','Петровна','Романовна','Сергеевна'])
)
INSERT INTO patient(id, full_name, birth_date, identity_ref, minor_verification_ref, minor_verified_by)
SELECT p.patient_id,
       family[1 + pg_temp.pick('family', p.n, cardinality(family))] || CASE WHEN female THEN 'а' ELSE '' END || ' ' ||
       given[1 + pg_temp.pick('given', p.n, cardinality(given))] || ' ' ||
       patronymic[1 + pg_temp.pick('patronymic', p.n, cardinality(patronymic))],
       oldest + 1 + pg_temp.pick('birthday', p.n, youngest - oldest),
       'LARGE-PATIENT-' || p.n,
       CASE WHEN minor THEN 'LARGE-MINOR-' || p.n END,
       CASE WHEN minor THEN md5('staff:1')::uuid END
FROM seed_patients p
JOIN cohorts ON p.n BETWEEN first_n AND last_n
JOIN names ON female = (pg_temp.pick('sex', p.n, 2) = 1)
CROSS JOIN surnames;

CREATE TEMP TABLE seed_offers (
    n int,
    variant int,
    service_id uuid NOT NULL,
    PRIMARY KEY (n, variant)
) ON COMMIT DROP;

-- Each specialty shares its own services across three doctors. No demo catalog dependencies.
INSERT INTO seed_offers(n, variant, service_id)
SELECT d.n, v.variant, pg_temp.seed_id('large-service', ((d.n - 1) % 6) * 10 + v.variant)
FROM seed_doctors d CROSS JOIN generate_series(1, 3) AS v(variant)
WHERE v.variant < 3 OR d.specialty = 'Терапия';

INSERT INTO medical_service(id, code, display_name, kind, description, preparation, min_age, max_age, requires_referral)
SELECT o.service_id, 'LARGE_' || d.n || '_' || o.variant,
       CASE o.variant WHEN 1 THEN d.specialty || ': повторная консультация'
                      WHEN 2 THEN d.specialty || ': первичная консультация'
                      ELSE 'Терапия: процедура курса' END,
       CASE WHEN o.variant = 3 THEN 'procedure' ELSE 'consultation' END,
       CASE o.variant WHEN 1 THEN 'Обсуждение результатов и динамики лечения.'
                      WHEN 2 THEN 'Знакомство с врачом, осмотр и план обследования.'
                      ELSE 'Одна процедура из назначенного врачом курса.' END,
       CASE WHEN o.variant = 3 THEN 'Следуйте рекомендациям врача в карточке курса.'
            ELSE 'Возьмите результаты предыдущих исследований, если они есть.' END,
       CASE WHEN d.specialty = 'Педиатрия' THEN 0 ELSE 18 END,
       CASE WHEN d.specialty = 'Педиатрия' THEN 17 ELSE 0 END, o.variant = 3
FROM seed_offers o JOIN seed_doctors d USING (n)
WHERE d.n <= 6;

INSERT INTO service_price(id, service_id, price_kopecks, currency, duration_minutes, valid_from)
SELECT pg_temp.seed_id('large-price', n * 10 + variant), service_id,
       CASE variant WHEN 1 THEN 150000 + n * 5000 WHEN 2 THEN 220000 + n * 7000 ELSE 95000 END,
       'RUB', CASE WHEN variant = 2 THEN 45 ELSE 30 END, current_date - 1200
FROM seed_offers WHERE n <= 6;

INSERT INTO doctor_service(id, doctor_id, service_id, valid_from)
SELECT pg_temp.seed_id('large-admission', n * 10 + variant), d.doctor_id, o.service_id, current_date - 1200
FROM seed_offers o JOIN seed_doctors d USING (n);
