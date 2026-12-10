import type { Route } from "@playwright/test";

import type { DemoData } from "./data";
import { DAY, sessionFor } from "./data";

export type CapturedRequest = {
  path: string;
  method: string;
  body?: unknown;
};

const SELF = sessionFor("doctor", "Врач Проверочный").staff.name;

/**
 * Перехват `/v1/**` для fast-лейна: ответы детерминированы, данные — из run_id.
 * Один экранный ресурс на сценарий; неизвестные списки пустые.
 */
export function createApiMock(data: DemoData, requests: CapturedRequest[]) {
  const encounter = {
    name: "encounters/e1",
    appointment: data.appointment.name,
    responsibleDoctor: SELF,
    patient: data.patient.name,
    openedAt: `${DAY}T10:05:00+03:00`,
    closedAt: null,
    etag: "1",
  };
  const referral = {
    name: "referrals/rf1",
    encounter: encounter.name,
    responsibleDoctor: SELF,
    author: SELF,
    createdAt: `${DAY}T10:20:00+03:00`,
    study: "Общий анализ крови",
    cancelledAt: null,
    cancelReason: null,
    etag: "1",
  };
  const result = {
    name: "results/res1",
    referral: referral.name,
    version: 1,
    author: SELF,
    enteredAt: `${DAY}T11:00:00+03:00`,
    performedAt: `${DAY}T10:40:00+03:00`,
    source: "Лаборатория",
    resultText: "Гемоглобин 140",
    correctionReason: null,
  };
  const result2 = {
    ...result,
    name: "results/res2",
    version: 2,
    enteredAt: `${DAY}T11:30:00+03:00`,
    resultText: "Гемоглобин 142",
    correctionReason: "Уточнение единиц",
  };
  const doctors = [
    data.doctor,
    {
      name: "staff/d2",
      fullName: "Врач Второй",
      role: "doctor",
      specialty: "Терапия",
      active: true,
    },
  ];
  const transferItem = {
    name: encounter.name,
    responsibleDoctor: "staff/d1",
    specialty: "Терапия",
    etag: "1",
  };

  return async (route: Route): Promise<void> => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body = request.postDataJSON() as Record<string, unknown> | undefined;
    requests.push(body ? { path, method, body } : { path, method });

    const reply = (value: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(value),
      });

    if (path === "/v1/sessions:login")
      return reply(sessionFor("registrar", "Тестовый Регистратор"));
    if (path === "/v1/staff" && method === "GET") return reply({ items: doctors });
    if (path === "/v1/staff/d1" && method === "PATCH")
      return reply({
        ...data.doctor,
        ...(body?.resource as object),
        etag: "2",
      });
    if (path === "/v1/patients" && method === "GET")
      return reply({ items: [data.patient] });
    if (path === "/v1/schedules") return reply({ items: [data.schedule] });
    if (path === "/v1/appointments" && method === "GET")
      return reply({ items: [data.appointment] });
    if (path === "/v1/appointments" && method === "POST")
      return reply({ ...data.appointment, name: "appointments/a2", etag: "1" });
    if (path === "/v1/appointments/a1:start")
      return reply(encounter);
    if (path === "/v1/appointments/a1:reschedule")
      return reply({ ...data.appointment, ...body, etag: "2" });
    if (path === "/v1/appointments/a1:cancel")
      return reply({
        ...data.appointment,
        status: "CANCELLED",
        cancelReason: body?.reason,
        etag: "3",
      });

    if (path === "/v1/encounters" && method === "GET")
      return reply({ items: [encounter] });
    if (path === "/v1/encounters/e1" && method === "GET") return reply(encounter);
    if (path === "/v1/encounters/e1:complete")
      return reply({ ...encounter, closedAt: `${DAY}T12:00:00+03:00`, etag: "2" });
    if (path === "/v1/encounters/e1:transfer")
      return reply({ ...transferItem, responsibleDoctor: body?.newDoctor });
    if (path === "/v1/records" && method === "GET")
      return reply({ items: [] });
    if (path === "/v1/records" && method === "POST")
      return reply({ name: "records/r1", encounter: encounter.name, version: 1 });
    if (path === "/v1/prescriptions" && method === "GET")
      return reply({ items: [] });
    if (path === "/v1/prescriptions" && method === "POST")
      return reply({ name: "prescriptions/p1", encounter: encounter.name });
    if (path === "/v1/referrals" && method === "GET")
      return reply({ items: [referral] });
    if (path === "/v1/referrals" && method === "POST")
      return reply(referral);
    if (path === "/v1/referrals/rf1" && method === "GET") return reply(referral);
    if (path === "/v1/resultQueue")
      return reply({ items: [result] });
    if (path === "/v1/results" && method === "GET")
      return reply({ items: [result, result2] });
    if (path === "/v1/results" && method === "POST")
      return reply({ ...result, name: "results/res2", version: 2 });
    if (path === "/v1/reviews" && method === "GET")
      return reply({ items: [] });
    if (path === "/v1/reviews" && method === "POST")
      return reply({ name: "reviews/rv1", result: result.name, version: 1 });

    if (path === "/v1/transferItems")
      return reply({ items: [transferItem] });
    if (path === "/v1/auditEntries")
      return reply({
        items: [
          {
            name: "audit/a1",
            eventAt: `${DAY}T10:30:00+03:00`,
            actor: "staff/d1",
            action: "TransferEncounter",
            entityType: "encounter",
            entityId: "e1",
            outcome: "SUCCESS",
            oldDoctor: "staff/d1",
            newDoctor: "staff/d2",
            reason: "Проверка передачи",
          },
        ],
      });
    if (path === "/v1/monthlyWorkloads")
      return reply({
        items: [
          {
            month: "2026-12",
            doctor: "staff/d1",
            workingMinutes: 600,
            completedMinutes: 300,
            completedCount: 5,
            utilization: 0.5,
            delta: 0.02,
            refreshedAt: `${DAY}T09:00:00+03:00`,
          },
        ],
      });
    if (path === "/v1/analytics/status")
      return reply({ refreshedAt: `${DAY}T09:00:00+03:00` });
    if (path === "/v1/analytics:refresh")
      return reply({ refreshedAt: `${DAY}T12:30:00+03:00` });
    return reply({ items: [] });
  };
}
