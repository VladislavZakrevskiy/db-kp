import {
  assert,
  choose,
  expect,
  id,
  local,
  utc,
  rows,
  one,
  proof,
  shot,
  api,
  request,
  submit,
  login,
  password,
  field,
  button,
  row,
  tabTo,
  booking,
  snapshot,
  checkBooking,
} from "./harness.mjs";
const min = 60000;
// The pinned Chromium's native controls expose month/day/year, hour/minute, AM/PM.
// Tab traverses the actual page; assert the value before submitting the form.
async function enterTime(page, input, timestamp) {
  const value = local(timestamp),
    [year, month, day, hour, minute] = value.split(/[-T:]/);
  await tabTo(page, input);
  await page.keyboard.type(month + day + year);
  await page.keyboard.press("Tab");
  await page.keyboard.type(
    String(Number(hour) % 12 || 12).padStart(2, "0") +
      minute +
      (Number(hour) < 12 ? "a" : "p"),
  );
  await expect(input).toHaveValue(value);
}
export async function registrar(reg, admin, doctor, base, shifts) {
  const p = reg.page,
    [shift, second] = shifts;
  const inspector = p.getByRole("region", { name: "Инспектор записи" });
  const register = p.getByRole("region", { name: "Дневной реестр" });
  const entry = (appointment) =>
    register.getByRole("row").filter({
      has: button(p, `Выбрать запись на ${local(appointment.startsAt).replace("T", " ")}`),
    });
  await button(p, "Новый пациент").click();
  const fullName = "Пациент Приёмочный",
    birth = "1988-01-19",
    today = local(Date.now()).slice(0, 10);
  const cardPosts = [];
  const trackCreation = (req) => {
    const path = new URL(req.url()).pathname;
    if (req.method() === "POST" && ["/v1/patients", "/v1/minors"].includes(path)) {
      cardPosts.push(path);
    }
  };
  p.on("request", trackCreation);
  try {
    await field(p, "ФИО пациента").fill(fullName);
    await field(p, "Дата рождения").fill(today);
    await field(p, "Реквизиты документа").fill("E2E-A");
    await expect(button(p, "Создать пациента")).toHaveCount(0);
    await button(p, "Сверить детскую карту…").click();
    const verification = p.getByRole("dialog", { name: "Создать детскую карту?" });
    await expect(verification).toContainText(fullName);
    await expect(verification).toContainText(today);
    await expect(verification).toContainText("E2E-A");
    await expect(field(verification, "Основание очной проверки карты")).toHaveValue("");
    await expect(button(verification, "Документы сверены, сохранить")).toBeDisabled();
    await button(verification, "Отмена").click();
    await expect(verification).toBeHidden();
    await expect(field(p, "ФИО пациента")).toHaveValue(fullName);
    await expect(field(p, "Дата рождения")).toHaveValue(today);
    await expect(field(p, "Реквизиты документа")).toHaveValue("E2E-A");
    assert.deepEqual(cardPosts, []);
  } finally {
    p.off("request", trackCreation);
  }

  // The adult endpoint must still reject a direct request bypassing verification.
  const rejected = await api(reg, "patients", {
    resource: { fullName, birthDate: today, identityRef: "E2E-A" },
    requestId: crypto.randomUUID(),
  }, 3);
  assert.match(rejected.message, /совершеннолет/);
  assert.deepEqual(
    await rows(
      "SELECT id FROM patient WHERE identity_ref='E2E-A' OR (full_name=$1 AND birth_date=$2)",
      fullName,
      today,
    ),
    [],
  );
  await field(p, "Дата рождения").fill(birth);
  const patient = (await submit(p, "Создать пациента", "patients")).patient;
  await button(p, "Новая карточка").click();
  await field(p, "ФИО пациента").fill(fullName);
  await field(p, "Дата рождения").fill(birth);
  await field(p, "Реквизиты документа").fill("E2E-B");
  const warning = await submit(p, "Создать пациента", "patients");
  assert.deepEqual(
    warning.duplicates.map((v) => v.name),
    [patient.name],
  );
  await expect(
    p.getByText("Сверьте реквизиты. Карточки не объединяются."),
  ).toBeVisible();
  assert.equal(
    (
      await one(
        "SELECT count(*)::int n FROM patient WHERE full_name=$1",
        fullName,
      )
    ).n,
    1,
  );
  const otherPatient = (
    await submit(p, "Подтверждаю: это другой человек", "patients")
  ).patient;
  assert.notEqual(patient.name, otherPatient.name);
  await tabTo(p, field(p, "Документ для поиска"));
  await p.keyboard.type("E2E-A");
  await tabTo(p, button(p, "Найти пациента"));
  await p.keyboard.press("Enter");
  const patientRow = row(p, "E2E-A");
  await expect(patientRow).toContainText(fullName);
  await tabTo(p, button(patientRow, /^Выбрать пациента/));
  await p.keyboard.press("Enter");
  await expect(inspector).toContainText(fullName);
  await expect(inspector).toContainText("E2E-A");
  proof(
    "ФТ-1: детская карта требует сверки, CreatePatient отклоняет несовершеннолетнего, предупреждение без слияния, поиск с клавиатуры",
    { patient: patient.name, distinct: otherPatient.name },
  );
  await choose(
    p,
    "Врач расписания",
    `${doctor.staff.fullName} · ${doctor.staff.specialty}`,
  );
  const start = field(p, "Начало записи (МСК)"),
    end = field(p, "Конец записи (МСК)"),
    sc = field(p, "Рабочий интервал для записи");
  await sc.click();
  await p.keyboard.press("End");
  await p.keyboard.press("Enter");
  await enterTime(p, start, base + min);
  await enterTime(p, end, base + 31 * min);
  // Forward the real request and lose only its response after the gateway commits.
  let committed, originalPayload;
  await p.route(
    "**/v1/appointments",
    async (route) => {
      originalPayload = route.request().postDataJSON();
      const r = await route.fetch();
      assert.ok(r.ok());
      committed = await r.json();
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await tabTo(p, button(p, "Записать"));
  await p.keyboard.press("Enter");
  await expect(
    p.getByText("Исход не подтверждён.", { exact: false }),
  ).toBeVisible();
  const retry = p.waitForRequest(
    (r) =>
      r.method() === "POST" && new URL(r.url()).pathname === "/v1/appointments",
  );
  const first = await submit(
    p,
    "Повторить исходную команду",
    "appointments",
    0,
    p,
    "POST",
    true,
  );
  assert.deepEqual((await retry).postDataJSON(), originalPayload);
  assert.deepEqual(first, committed);
  assert.equal(
    (
      await one(
        "SELECT count(*)::int n FROM audit_entry WHERE entity_id=$1 AND action='CreateAppointment' AND outcome='SUCCESS'",
        id(first.name),
      )
    ).n,
    1,
  );
  const initial = await checkBooking(reg, first);
  assert.equal(initial.patient_id, id(patient.name));
  const far = base + 2 * 86400000;
  await api(admin, "staff", {
    resource: {
      role: "registrar",
      fullName: "Вторая регистратура",
      login: "e2e-registrar",
    },
    password,
  });
  const secondReg = await login("e2e-registrar"),
    staff = [reg, secondReg];
  const race = async (reqs, label) => {
    const responses = await Promise.all(
      reqs.map((b, i) => request(staff[i], "appointments", b)),
    );
    assert.deepEqual(
      responses.map((r) => r.code).sort((a, b) => a - b),
      [0, 9],
    );
    const i = responses.findIndex((r) => r.code === 0),
      a = responses[i].data;
    const winners = await rows(
      "SELECT id FROM appointment WHERE request_id=ANY($1::uuid[])",
      reqs.map((r) => r.requestId),
    );
    assert.deepEqual(winners, [{ id: id(a.name) }]);
    assert.deepEqual(
      await rows(
        "SELECT entity_id FROM audit_entry WHERE entity_id=$1 AND outcome='SUCCESS' AND action='CreateAppointment'",
        id(a.name),
      ),
      [{ entity_id: id(a.name) }],
    );
    proof(label, {
      appointment: a.name,
      codes: responses.map((r) => r.code),
      registrars: staff.map((s) => s.staff.name),
    });
    return [a, reqs[i], staff[i]];
  };
  const [booked, original, winner] = await race(
    [patient, otherPatient].map((pt) =>
      booking(pt.name, shift, far, far + 30 * min),
    ),
    "ФТ-2: два пациента, один врач, один слот",
  );
  await race(
    [shift, second].map((s) =>
      booking(otherPatient.name, s, far + 30 * min, far + 60 * min),
    ),
    "ФТ-2: один пациент, разные врачи, смежный слот",
  );
  assert.equal((await api(winner, "appointments", original)).name, booked.name);
  await api(
    winner,
    "appointments",
    {
      ...original,
      resource: { ...original.resource, endsAt: utc(far + 31 * min) },
    },
    3,
  );
  assert.equal(
    (
      await one(
        "SELECT count(*)::int n FROM audit_entry WHERE entity_id=$1 AND action='CreateAppointment' AND outcome='SUCCESS'",
        id(booked.name),
      )
    ).n,
    1,
  );
  await api(
    reg,
    "appointments",
    booking(
      patient.name,
      shift,
      far + 20 * 86400000,
      far + 20 * 86400000 + min,
    ),
    9,
  );
  const occupied = await api(
    reg,
    "appointments",
    booking(otherPatient.name, shift, base + 40 * min, base + 70 * min),
  );
  await start.fill(local(base + 40 * min));
  await end.fill(local(base + 70 * min));
  const move = first.name + ":reschedule";
  const conflict = await submit(p, "Перенести запись", move, 9);
  assert.match(conflict.message, /занят/);
  // Reload can also show the local occupied-slot alert alongside the server error.
  await expect(inspector.getByRole("alert").filter({ hasText: conflict.message })).toBeVisible();
  await button(p, "Перечитать расписание").click();
  await expect(entry(first)).toBeVisible();
  await expect(start).toHaveValue(local(base + 40 * min));
  await expect(end).toHaveValue(local(base + 70 * min));
  await shot(inspector, "01-conflict");
  await api(
    reg,
    move,
    {
      doctor: shift.doctor,
      schedule: shift.name,
      startsAt: occupied.startsAt,
      endsAt: occupied.endsAt,
      etag: first.etag,
    },
    9,
  );
  assert.deepEqual(await snapshot(first.name), initial);
  await start.fill(local(base));
  await end.fill(local(base + 30 * min));
  const moved = await submit(p, "Перенести запись", move);
  assert.equal(moved.name, first.name);
  assert.equal(Number(moved.etag), Number(first.etag) + 1);
  await checkBooking(reg, moved);
  await expect(inspector).toContainText("Запись перенесена");
  await expect(start).toHaveValue(local(base));
  const roster = entry(moved);
  await expect(roster).toContainText("Запланирована");
  await expect(roster).toContainText(local(base).slice(11));
  await expect(roster).toContainText(fullName);
  await shot(register, "02-roster");
  const dayField = field(p, "День расписания (МСК)");
  await dayField.fill(local(occupied.startsAt).slice(0, 10));
  await field(p, "Документ для поиска").fill("E2E-B");
  await button(p, "Найти пациента").click();
  await button(row(p, "E2E-B"), /^Выбрать пациента/).click();
  const occupiedRow = entry(occupied);
  await button(occupiedRow, /^Выбрать запись/).click();
  await button(inspector, /^Отменить запись/).click();
  const cancelDialog = p.getByRole("dialog", { name: "Отменить запись?" });
  await cancelDialog.waitFor();
  await field(cancelDialog, "Причина отмены").fill("Смена времени");
  await submit(
    p,
    "Отменить запись",
    occupied.name + ":cancel",
    0,
    cancelDialog,
  );
  await expect(occupiedRow).toContainText("Отменена");
  await expect(occupiedRow).toContainText("Смена времени");
  await dayField.fill(local(base).slice(0, 10));
  const cancelled = await snapshot(occupied.name);
  assert.equal(cancelled.status, "CANCELLED");
  assert.equal(cancelled.cancel_reason, "Смена времени");
  // The UI must supply request_id, otherwise a lost response cannot be replayed.
  assert.deepEqual(
    await rows(
      "SELECT action FROM appointment_command WHERE appointment_id=$1 ORDER BY action",
      id(first.name),
    ),
    [{ action: "CreateAppointment" }, { action: "RescheduleAppointment" }],
  );
  assert.deepEqual(
    await rows(
      "SELECT action FROM appointment_command WHERE appointment_id=$1 ORDER BY action",
      id(occupied.name),
    ),
    [{ action: "CancelAppointment" }, { action: "CreateAppointment" }],
  );
  await api(
    reg,
    "appointments",
    booking(otherPatient.name, shift, base + 40 * min, base + 70 * min),
  );
  proof(
    "ФТ-2/ТК-2/ТК-3: отказ UI и API без изменений, перенос, повтор, отмена и повторная бронь",
    {
      id: moved.name,
      oldVersion: first.etag,
      newVersion: moved.etag,
      start: moved.startsAt,
      status: moved.status,
    },
  );
  // Two independently authenticated registrar forms retain different drafts based on the same etag.
  const q = secondReg.page;
  await choose(
    q,
    "Врач расписания",
    `${doctor.staff.fullName} · ${doctor.staff.specialty}`,
  );
  for (const page of [p, q]) {
    await page.getByText("Ведение рабочих интервалов", { exact: true }).click();
    await button(page, /^Редактировать интервал/)
      .first()
      .click();
  }
  const endLabel = "Конец рабочего интервала (МСК)";
  await field(p, endLabel).fill(local(far + 3 * 86400000));
  await field(q, endLabel).fill(local(far + 4 * 86400000));
  const updated = await submit(
    p,
    "Сохранить интервал",
    shift.name,
    0,
    p,
    "PATCH",
  );
  await submit(q, "Сохранить интервал", shift.name, 10, q, "PATCH");
  await expect(field(q, endLabel)).toHaveValue(local(far + 4 * 86400000));
  assert.equal(
    utc(
      (await one("SELECT ends_at FROM schedule WHERE id=$1", id(shift.name)))
        .ends_at,
    ),
    utc(updated.endsAt),
  );
  await button(p, /^Удалить рабочий интервал/).click();
  let deleteDialog = p.getByRole("dialog");
  await deleteDialog.waitFor();
  await submit(p, "Удалить интервал", shift.name, 9, deleteDialog, "DELETE");
  await button(deleteDialog, "Отмена").click();
  await button(p, "Новый интервал").click();
  await field(p, "Начало рабочего интервала (МСК)").fill(
    local(base + 8 * 86400000),
  );
  await field(p, endLabel).fill(local(base + 8 * 86400000 + 30 * min));
  const unused = await submit(p, "Создать рабочий интервал", "schedules");
  await api(reg, unused.name + "?etag=0", undefined, 10, "DELETE");
  await button(p, /^Удалить рабочий интервал/).click();
  deleteDialog = p.getByRole("dialog");
  await deleteDialog.waitFor();
  await submit(p, "Удалить интервал", unused.name, 0, deleteDialog, "DELETE");
  assert.deepEqual(
    await rows("SELECT id FROM schedule WHERE id=$1", id(unused.name)),
    [],
  );
  proof(
    "ФТ-2: две формы расписания; DeleteSchedule защищает версию и историю",
    { schedule: shift.name, etag: updated.etag, deleted: unused.name },
  );
  await q.context().close();
  return { patient, otherPatient, moved };
}
