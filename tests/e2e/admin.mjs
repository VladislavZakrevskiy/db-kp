import {
  assert,
  choose,
  expect,
  id,
  one,
  rows,
  proof,
  shot,
  api,
  submit,
  field,
  button,
  row,
  local,
} from "./harness.mjs";
import { diagnosis, resultText } from "./clinical.mjs";
export async function administer(reg, admin, doc, other, shift, main, patient) {
  const p = admin.page,
    section = (name) => p.getByRole("region", { name, exact: true }),
    navigate = (name) => p.getByRole("link", { name, exact: true }).click(),
    transfers = section("Передача работы"),
    old = doc.staff.name,
    next = other.staff.name;
  const month = local(Date.now()).slice(0, 7);
  async function workload() {
    const w = (await api(admin, "monthlyWorkloads?month=" + month)).items.find(
      (v) => v.doctor === old,
    );
    assert.ok(w);
    const result = { count: w.completedCount, minutes: w.completedMinutes };
    const sql = await one(
      "SELECT completed_count AS count,completed_minutes::float8 AS minutes FROM mv_monthly_workload WHERE doctor_id=$1 AND month_start=$2",
      id(old),
      month + "-01",
    );
    assert.deepEqual(sql, result);
    return result;
  }
  await rows("SELECT refresh_monthly_workload(true)");
  const initial = await workload();
  // Two pre-booked appointments for *today* must also exist at 23:59. Set up a prior-day
  // booking fixture instead of backdating a real gateway command or changing any clock.
  const workloadPatient = (
    await api(reg, "patients", {
      resource: { fullName: "Контроль нагрузки", birthDate: "1980-05-04" },
    })
  ).patient;
  const slots = await rows(
    `WITH boundaries AS (SELECT date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow' AS day),
    times AS (SELECT t FROM boundaries CROSS JOIN LATERAL generate_series(day,day+interval '23 hours 30 minutes',interval '30 minutes') t WHERE NOT EXISTS (SELECT FROM appointment WHERE doctor_id=$1 AND status<>'CANCELLED' AND tstzrange(starts_at,ends_at,'[)') && tstzrange(t,t+interval '30 minutes','[)')) ORDER BY t LIMIT 2)
    INSERT INTO appointment(patient_id,doctor_id,schedule_id,starts_at,ends_at,status,created_by,request_id,request_hash)
    SELECT $2,$1,$3,t,t+interval '30 minutes','BOOKED',$4,gen_random_uuid(),'prebooked-e2e-fixture' FROM times RETURNING id`,
    id(old),
    id(workloadPatient.name),
    id(shift.name),
    id(reg.staff.name),
  );
  assert.equal(slots.length, 2);
  const visits = [];
  for (const slot of slots) {
    const app = "appointments/" + slot.id,
      e = await api(doc, app + ":start", { etag: "1" });
    const rec = await api(doc, "records", {
      etag: "0",
      resource: { encounter: e.name, diagnosis: "Контроль 30 минут" },
    });
    const referrals = [];
    for (const study of ["Первое исследование", "Второе исследование"])
      referrals.push(
        await api(doc, "referrals", { resource: { encounter: e.name, study } }),
      );
    visits.push({ e, rec, referrals, app });
  }
  const [first, open] = visits;
  await api(doc, first.e.name + ":complete", { etag: first.e.etag });
  // Cancellation with a result is rejected even though the encounter is *open*.
  const originalRef = open.referrals[0];
  await api(doc, "results", {
    etag: "0",
    resource: {
      referral: originalRef.name,
      source: "Контроль",
      performedAt: new Date().toISOString(),
      resultText: "Синтетический результат",
    },
  });
  await api(
    doc,
    originalRef.name + ":cancel",
    { etag: originalRef.etag, reason: "Проверка" },
    9,
  );
  assert.equal(
    (
      await one(
        "SELECT cancelled_at FROM referral WHERE id=$1",
        id(originalRef.name),
      )
    ).cancelled_at,
    null,
  );
  await api(admin, "transferItems?closedEncounters=true", undefined, 3);
  await api(
    doc,
    "transferItems?closedEncounters=true&doctor=" + old,
    undefined,
    7,
  );
  const closedItems = (
    await api(admin, "transferItems?closedEncounters=true&doctor=" + old)
  ).items;
  assert.deepEqual(
    closedItems.map((i) => i.name).sort(),
    [main.enc.name, first.e.name].sort(),
  );
  for (const i of closedItems)
    assert.deepEqual(Object.keys(i).sort(), [
      "etag",
      "name",
      "responsibleDoctor",
      "specialty",
    ]);
  await p.goto("/admin/staff");
  await button(p, "Перечитать сотрудников").click();
  await field(p, "Поиск сотрудников").fill(doc.staff.login);
  const employee = section("Сотрудники").getByRole("row").filter({
    has: p.getByRole("cell", { name: doc.staff.login, exact: true }),
  });
  await button(employee, `Выбрать сотрудника: ${doc.staff.fullName}`).click();
  await button(section("Сотрудники"), `Отключить сотрудника: ${doc.staff.fullName}`).click();
  const disableDialog = p.getByRole("dialog");
  await disableDialog.waitFor();
  await submit(p, "Отключить сотрудника", old + ":disable", 0, disableDialog);
  await api(doc, "resultQueue", undefined, 7);
  await api(doc, open.e.name + ":complete", { etag: open.e.etag }, 7);
  await api(other, open.e.name + ":complete", { etag: open.e.etag }, 7);
  const openBefore = await one(
    "SELECT * FROM encounter WHERE id=$1",
    id(open.e.name),
  );
  assert.equal(openBefore.closed_at, null);
  await navigate("Передача");
  await choose(
    p,
    "Текущий ответственный врач",
    `${doc.staff.fullName} · ${doc.staff.specialty}`,
  );
  const reason = "Замещение на приёме";
  async function transfer(name, why) {
    await button(row(transfers, name), /^Выбрать для передачи/).click();
    const editor = p.getByRole("complementary", { name: "Передача ответственности" });
    await expect(editor).toContainText(name);
    await choose(
      p,
      "Новый ответственный",
      `${other.staff.fullName} · ${other.staff.specialty}`,
    );
    await field(editor, "Организационная причина передачи").fill(why);
    const result = await submit(
      p,
      "Передать ответственность",
      name + ":transfer",
      0,
      editor,
    );
    await expect(editor).toBeHidden();
    assert.equal(result.responsibleDoctor, next);
    const evt = await one(
      `SELECT actor_id,old_doctor_id,new_doctor_id,reason FROM audit_entry WHERE entity_id=$1 AND action=$2 AND outcome='SUCCESS'`,
      id(name),
      name.startsWith("encounters/") ? "TransferEncounter" : "TransferReferral",
    );
    assert.deepEqual(evt, {
      actor_id: id(admin.staff.name),
      old_doctor_id: id(old),
      new_doctor_id: id(next),
      reason: why,
    });
    return result;
  }
  const tr = await transfer(open.e.name, reason);
  const opened = await api(other, open.e.name);
  assert.equal(opened.closedAt, "");
  assert.equal(opened.openedAt, open.e.openedAt);
  assert.deepEqual(
    await rows(
      "SELECT author_id,responsible_doctor_id FROM referral WHERE encounter_id=$1",
      id(open.e.name),
    ),
    open.referrals.map(() => ({
      author_id: id(old),
      responsible_doctor_id: id(next),
    })),
  );
  assert.equal(
    (
      await one(
        "SELECT author_id FROM record_version WHERE id=$1",
        id(open.rec.name),
      )
    ).author_id,
    id(old),
  );
  await api(other, open.e.name + ":complete", { etag: tr.etag });
  // Both jobs finish, but independently aggregated minutes must not be multiplied by the four referrals.
  const raw = await one(
    `SELECT count(*)::int AS count,sum(extract(epoch FROM a.ends_at-a.starts_at)/60)::float8 AS minutes FROM appointment a JOIN encounter e ON e.appointment_id=a.id WHERE a.id=ANY($1::uuid[]) AND a.status='COMPLETED' AND e.closed_at IS NOT NULL`,
    slots.map((s) => s.id),
  );
  assert.deepEqual(raw, { count: 2, minutes: 60 });
  const stale = await workload();
  assert.deepEqual(stale, initial);
  await navigate("Витрины");
  await button(section("Обновление витрин"), "Обновить витрины").click();
  const publishDialog = p.getByRole("dialog");
  await publishDialog.waitFor();
  const refreshed = await submit(
    p,
    "Опубликовать витрины",
    "analytics:refresh",
    0,
    publishDialog,
  );
  assert.ok(Number.isFinite(Date.parse(refreshed.refreshedAt)));
  await expect(section("Обновление витрин")).toContainText(
    "Последнее успешное обновление (МСК)",
  );
  const after = await workload();
  assert.deepEqual(after, {
    count: initial.count + 2,
    minutes: initial.minutes + 60,
  });
  await navigate("Аналитика");
  await expect(
    p.getByText("BI-студия не подключена", { exact: true }),
  ).toBeVisible();
  await expect(p.getByRole("link", { name: "Открыть BI-студию" })).toHaveCount(
    0,
  );
  await field(p, "Месяц нагрузки").fill(month);
  await button(p, "Перечитать сводку").click();
  const summary = section("Месячная загрузка врачей"),
    summaryRow = row(summary, doc.staff.fullName).filter({
      has: p.getByText(month, { exact: true }),
    });
  await expect(summaryRow.getByRole("cell").nth(3)).toHaveText(
    String(after.count),
  );
  await expect(summaryRow.getByRole("cell").nth(4)).toHaveText(
    String(after.minutes),
  );
  await shot(summary, "05-workload");
  proof(
    "Снимок загрузки: два завершения по 30 минут при четырёх направлениях; устаревший и обновлённый отчёт",
    {
      month,
      doctor: old,
      appointmentIds: slots.map((s) => s.id),
      initial,
      stale,
      after,
      independentBaseTables: raw,
    },
  );
  await navigate("Передача");
  await choose(
    p,
    "Текущий ответственный врач",
    `${doc.staff.fullName} · ${doc.staff.specialty}`,
  );
  await transfer(main.ref.name, "Передача рассмотрения");
  assert.equal((await api(other, main.ref.name)).author, old);
  await api(other, patient.name + "/chart");
  await api(other, "reviews", {
    etag: "0",
    resource: { result: main.next.name, conclusion: "Проверено преемником" },
  });
  await api(other, patient.name + "/chart", undefined, 7);
  await field(transfers, "Закрытые приёмы для исправления протокола").check();
  await expect(row(transfers, main.enc.name)).toBeVisible();
  await expect(transfers).not.toContainText(diagnosis);
  await expect(transfers).not.toContainText(resultText);
  await shot(transfers, "06-closed-transfer");
  await transfer(main.enc.name, "Исправление закрытого протокола");
  const corrected = await api(other, "records", {
    etag: String(main.protocol.version),
    resource: {
      encounter: main.enc.name,
      diagnosis: "Исправленный Д-11",
      correctionReason: "Сверка документа",
    },
  });
  assert.equal(corrected.author, next);
  assert.equal(corrected.version, 3);
  assert.equal((await api(other, main.enc.name)).closedAt, main.enc.closedAt);
  assert.equal(
    (
      await one(
        "SELECT author_id FROM record_version WHERE id=$1",
        id(main.protocol.name),
      )
    ).author_id,
    id(old),
  );
  await p.getByRole("link", { name: "Открыть аудит" }).click();
  await field(p, "Идентификатор объекта").fill(id(open.e.name));
  await button(p, "Показать события").click();
  const audit = section("Технический аудит");
  await expect(row(audit, "TransferEncounter").filter({ hasText: id(open.e.name) })).toContainText(reason);
  await shot(audit, "07-transfer-audit");
  await expect(p.locator("main")).not.toContainText(diagnosis);
  await expect(p.locator("main")).not.toContainText(resultText);
  await api(other, "resultQueue");
  await api(
    admin,
    next,
    { resource: { ...other.staff, role: "registrar", specialty: "" } },
    0,
    "PATCH",
  );
  await api(other, "resultQueue", undefined, 7);
  await api(other, "patients?identityRef=E2E-A");
  proof(
    "ФТ-5: отключение и изменение роли действуют на выданный токен; передача открытого приёма, отдельного направления и закрытого протокола",
    {
      closed: main.enc.name,
      open: open.e.name,
      oldDoctor: old,
      newDoctor: next,
      originalAuthor: old,
      amendmentAuthor: corrected.author,
      reason,
    },
  );
}
