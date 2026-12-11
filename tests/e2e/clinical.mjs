import {
  assert,
  expect,
  id,
  local,
  utc,
  rows,
  one,
  proof,
  shot,
  api,
  submit,
  field,
  button,
  tabTo,
  snapshot,
  checkBooking,
} from "./harness.mjs";
export const diagnosis = "Синтетический диагноз Д-11",
  resultText = "Синтетический показатель Р-1";
export async function clinical(reg, admin, doc, other, { patient, moved }) {
  const p = doc.page,
    chartPath = patient.name + "/chart",
    chartPanel = p.getByRole("region", { name: "Полная медицинская карта" });
  const work = p.getByRole("region", { name: "Ведение приёма" });
  const apptRow = () => p.getByRole("region", { name: "Мои записи" })
    .getByRole("listitem").filter({ hasText: local(moved.startsAt).slice(11) });
  const list = async (name) => {
    await field(p, "Рабочий список").click();
    await p.getByRole("option", { name }).click();
  };
  const tab = (name) => work.getByRole("tab", { name, exact: true }).click();
  let closedVisit = false;
  const chart = async (allowed) => {
    const response = await api(doc, chartPath, undefined, allowed ? 0 : 7);
    if (closedVisit) await button(work, "Открыть полную карту").click();
    else await button(apptRow(), /^Открыть карту/).click();
    if (allowed) {
      assert.equal(response.patient.name, patient.name);
      await expect(
        chartPanel.getByText(patient.fullName, { exact: true }),
      ).toBeVisible();
    } else {
      await expect(chartPanel.getByRole("alert")).toContainText("прав");
      await expect(chartPanel.getByRole("definition")).toHaveCount(0);
      await expect(chartPanel).not.toContainText(patient.fullName);
    }
    await button(chartPanel, "Закрыть карту").click();
    await expect(chartPanel).toBeHidden();
    return response;
  };
  for (const u of [reg, admin, other]) await api(u, chartPath, undefined, 7);
  await api(null, chartPath, undefined, 16);
  await api({ token: "invalid-test-credential" }, chartPath, undefined, 16);
  const startPath = moved.name + ":start",
    tag = { etag: moved.etag };
  const before = await snapshot(moved.name);
  await api(other, startPath, tag, 7);
  assert.deepEqual(await snapshot(moved.name), before);
  await rows(
    "ALTER TABLE audit_entry ADD CONSTRAINT e2e_audit_unavailable CHECK (action<>'StartAppointment' OR outcome<>'SUCCESS') NOT VALID",
  );
  try {
    await api(doc, startPath, tag, 13);
  } finally {
    await rows("ALTER TABLE audit_entry DROP CONSTRAINT e2e_audit_unavailable");
  }
  assert.deepEqual(await snapshot(moved.name), before);
  assert.deepEqual(
    await rows(
      "SELECT id FROM encounter WHERE appointment_id=$1",
      id(moved.name),
    ),
    [],
  );
  await button(p, "Обновить рабочее место").first().click();
  await apptRow().waitFor();
  await chart(true);
  await button(apptRow(), /^Начать приём/).click();
  const enc = await submit(p, "Начать приём", startPath, 0,
    p.getByRole("dialog", { name: "Начать приём?" }));
  assert.equal(enc.appointment, moved.name);
  await api(doc, startPath, tag, 10);
  assert.deepEqual(
    await rows(
      "SELECT id FROM encounter WHERE appointment_id=$1",
      id(moved.name),
    ),
    [{ id: id(enc.name) }],
  );
  assert.equal((await snapshot(moved.name)).status, "IN_PROGRESS");
  assert.equal(
    (
      await one(
        "SELECT count(*)::int n FROM audit_entry WHERE entity_id=$1 AND action='StartAppointment' AND outcome='SUCCESS'",
        id(enc.name),
      )
    ).n,
    1,
  );
  proof(
    "ТК-1/ФТ-3: отказ чужому врачу и отказ записи аудита откатывают D4/D5; повтор не создаёт второго приёма",
    { appointment: moved.name, encounter: enc.name, startEvents: 1 },
  );
  await expect(work.getByRole("heading", { name: patient.fullName })).toBeVisible();
  const complaints = field(work, "Жалобы");
  await tabTo(p, complaints);
  await p.keyboard.insertText("Синтетическая жалоба");
  await tabTo(p, button(work, "Сохранить версию"));
  await p.keyboard.press("Enter");
  await expect(field(work, "Диагноз")).toBeFocused();
  await expect(work).toContainText("Введите диагноз");
  await expect(button(work, "Завершить приём")).toBeDisabled();
  // API принимает неполную версию, но не разрешает закрыть приём без диагноза.
  const partial = await api(doc, "records", {
    resource: { encounter: enc.name, complaints: "Синтетическая жалоба" }, etag: "0",
  });
  assert.equal(partial.version, 1);
  const complete = enc.name + ":complete";
  await api(doc, complete, { etag: enc.etag }, 9);
  await button(p, "Перечитать приём").click();
  await button(work, "Сверил версии: оставить мой ввод").click();
  await expect(complaints).toHaveValue("Синтетическая жалоба");
  assert.equal((await snapshot(moved.name)).status, "IN_PROGRESS");
  assert.equal(
    (await one("SELECT closed_at FROM encounter WHERE id=$1", id(enc.name)))
      .closed_at,
    null,
  );
  await tabTo(p, field(work, "Диагноз"));
  await p.keyboard.insertText(diagnosis);
  await field(work, "Причина исправления протокола").fill("Уточнение осмотра");
  const protocol = await submit(
    p,
    "Сохранить версию",
    "records",
    0,
    work,
    "POST",
    true,
  );
  assert.equal(protocol.version, 2);
  await api(
    doc,
    "records",
    { resource: { encounter: enc.name, diagnosis: "устарел" }, etag: "1" },
    10,
  );
  assert.equal(
    (
      await one(
        "SELECT count(*)::int n FROM record_version WHERE encounter_id=$1",
        id(enc.name),
      )
    ).n,
    2,
  );
  await tab("Назначения");
  await field(work, "Препарат, дозировка, способ и длительность").fill(
    "Учебное назначение",
  );
  const rx = await submit(p, "Оформить назначение", "prescriptions", 0, work);
  assert.equal(rx.encounter, enc.name);
  await tab("Направления");
  await field(work, "Наименование исследования").fill("Исследование МИС");
  const ref = await submit(p, "Оформить направление", "referrals", 0, work);
  assert.equal(ref.encounter, enc.name);
  const detail = p.getByRole("region", { name: "Рабочая область врача" });
  await button(detail, "К приёму").click();
  await button(work, "Завершить приём").click();
  const closeDialog = p.getByRole("dialog");
  await closeDialog.waitFor();
  const closed = await submit(p, "Завершить приём", complete, 0, closeDialog);
  assert.equal(closed.name, enc.name);
  assert.equal(Number(closed.etag), Number(enc.etag) + 1);
  assert.ok(Date.parse(closed.closedAt));
  assert.deepEqual(await api(doc, enc.name), closed);
  const ec = await one(
    "SELECT closed_at,version FROM encounter WHERE id=$1",
    id(enc.name),
  );
  assert.equal(utc(ec.closed_at), utc(closed.closedAt));
  assert.equal(String(ec.version), closed.etag);
  const finalBooking = await api(reg, moved.name);
  assert.equal(finalBooking.status, "COMPLETED");
  await checkBooking(reg, finalBooking);
  await expect(apptRow()).toContainText("Завершён");
  await expect(work).toContainText("Приём закрыт");
  await expect(button(work, "Завершить приём")).toHaveCount(0);
  await expect(work.getByText("Версия объекта", { exact: true })).toHaveCount(0);
  closedVisit = true;
  await list(/^Приёмы и передача/);
  await expect(p.getByRole("region", { name: "Мои приёмы и переданная работа" })
    .getByRole("listitem").filter({ hasText: local(enc.openedAt).replace("T", " ") }))
    .toContainText("Закрыт");
  await api(
    doc,
    "prescriptions",
    { resource: { encounter: enc.name, text: "После закрытия" } },
    9,
  );
  assert.deepEqual(
    await rows(
      "SELECT id FROM prescription WHERE encounter_id=$1",
      id(enc.name),
    ),
    [{ id: id(rx.name) }],
  );
  await chart(false);
  proof(
    "ФТ-3: диагноз обязателен, версии и COMPLETED совпадают между UI, API и SQL",
    {
      appointment: moved.name,
      appointmentVersion: finalBooking.etag,
      encounter: enc.name,
      encounterVersion: closed.etag,
      closedAt: closed.closedAt,
    },
  );
  const results = p.getByRole("region", { name: "Результаты исследования" });
  const openResults = async () => {
    await tab("Результаты");
    await button(work.getByRole("listitem").filter({ hasText: ref.study }), "Открыть результаты").click();
  };
  await openResults();
  await field(results, "Время исследования (МСК)").fill(local(Date.now()));
  await field(results, "Источник результата").fill("Учебный бланк");
  await field(results, "Содержание результата").fill(resultText);
  const first = await submit(p, "Сохранить результат", "results", 0, results);
  assert.equal(first.version, 1);
  assert.equal(first.referral, ref.name);
  await api(
    doc,
    ref.name + ":cancel",
    { etag: ref.etag, reason: "Проверка" },
    9,
  );
  assert.equal(
    (await one("SELECT cancelled_at FROM referral WHERE id=$1", id(ref.name)))
      .cancelled_at,
    null,
  );
  await button(detail, "К приёму").click();
  await chart(true);
  await list(/^На рассмотрении/);
  const queue = p.getByRole("region", { name: "Очередь рассмотрения" });
  const pending = queue.getByRole("listitem").filter({ hasText: ref.study });
  await expect(pending).toContainText("версия 1");
  await button(pending, "К результатам").click();
  const review = p.getByRole("dialog", { name: "Заключение · версия 1" });
  const saveReview = async (label, text, reason) => {
    await button(results, label).click();
    await field(review, "Заключение врача").fill(text);
    if (reason) await field(review, "Причина исправления заключения").fill(reason);
    const saved = await submit(p, label, "reviews", 0, review);
    await expect(review).toBeHidden();
    await expect(results.getByRole("article").filter({ hasText: text })).toBeVisible();
    return saved;
  };
  const rev1 = await saveReview("Рассмотреть результат", "Заключение первое");
  await expect(pending).toHaveCount(0);
  await list(/^Приёмы и передача/);
  await button(p, `Открыть приём, начатый ${local(enc.openedAt).replace("T", " ")}`).click();
  await chart(false);
  await openResults();
  const rev2 = await saveReview("Исправить заключение", "Заключение уточнено", "Опечатка");
  await button(detail, "К приёму").click();
  await chart(false);
  await openResults();
  await api(
    doc,
    "reviews",
    {
      resource: {
        result: first.name,
        conclusion: "Устаревшее",
        correctionReason: "Опечатка",
      },
      etag: "1",
    },
    10,
  );
  assert.deepEqual(
    await rows(
      "SELECT version,conclusion,doctor_id FROM result_review WHERE result_id=$1 ORDER BY version",
      id(first.name),
    ),
    [rev1, rev2].map((v) => ({
      version: v.version,
      conclusion: v.conclusion,
      doctor_id: id(doc.staff.name),
    })),
  );
  await expect(results.getByRole("group", { name: "Рассмотрение результата · версия 1" })).toBeVisible();
  const accept = button(results, "Сверил историю: принять версию 1");
  if (await accept.isVisible()) await accept.click();
  await field(results, "Время исследования (МСК)").fill(local(first.performedAt));
  await field(results, "Источник результата").fill(first.source);
  await field(results, "Содержание результата").fill(
    "Синтетический показатель Р-2",
  );
  await field(results, "Причина исправления результата").fill(
    "Повторная сверка",
  );
  const next = await submit(p, "Сохранить результат", "results", 0, results);
  assert.equal(next.version, 2);
  assert.equal(next.referral, ref.name);
  assert.deepEqual(await api(doc, next.name), next);
  await expect(
    results.getByText("Повторная сверка", { exact: true }).first(),
  ).toBeVisible();
  const reviewGroup = (version) => results.getByRole("group", {
    name: `Рассмотрение результата · версия ${version}`,
  });
  await expect(reviewGroup(2)).toContainText(next.resultText);
  await button(detail, "К приёму").click();
  const chart2 = await chart(true);
  await openResults();
  assert.deepEqual(
    chart2.results.map((v) => v.name),
    [first.name, next.name],
  );
  assert.deepEqual(
    chart2.reviews.map((v) => v.name),
    [rev1.name, rev2.name],
  );
  assert.equal(utc(chart2.encounters[0].closedAt), utc(closed.closedAt));
  assert.deepEqual(
    await rows(
      `SELECT r.id,r.version,r.result_text,a.patient_id FROM result_version r JOIN referral f ON f.id=r.referral_id JOIN encounter e ON e.id=f.encounter_id JOIN appointment a ON a.id=e.appointment_id WHERE f.id=$1 ORDER BY r.version`,
      id(ref.name),
    ),
    [first, next].map((r) => ({
      id: id(r.name),
      version: r.version,
      result_text: r.resultText,
      patient_id: id(patient.name),
    })),
  );
  assert.deepEqual(
    (await api(doc, "resultQueue")).items.map((v) => v.name),
    [next.name],
  );
  await shot(results, "03-result-versions");
  await button(results, "Открыть версию 1").click();
  for (const review of [rev1, rev2])
    await expect(
      reviewGroup(1).getByText(review.conclusion, { exact: true }),
    ).toBeVisible();
  await shot(reviewGroup(1), "04-review-history");
  proof(
    "ФТ-4/ФТ-5: новая версия возвращает право карты; после заключения и его правки карта закрыта",
    {
      resultIds: [first.name, next.name],
      versions: [first.version, next.version],
      reviews: [rev1.name, rev2.name],
      pending: next.name,
      closed: enc.name,
    },
  );
  return { enc: closed, ref, next, protocol };
}
