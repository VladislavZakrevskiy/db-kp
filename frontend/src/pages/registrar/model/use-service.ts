import { useState } from "react";

import { isBooked } from "../../../entities/appointment";
import { api, createTransport, resourceName } from "../../../shared/api";
import type { ApiOutput, Model } from "../../../shared/api/mis";
import { getSessionToken, notifyUnauthorized, useRead } from "../../../shared/lib";
import { serviceSlots } from "./service-slots";

const request = createTransport({ getToken: getSessionToken, onUnauthorized: notifyUnauthorized });
type Selection = { code: string; step?: string; accepted?: Model<"ServiceTerms"> };

export function useService({
  date,
  revision,
  patient,
  target,
  doctors,
  schedules,
  visits,
}: {
  date: string;
  revision: number;
  patient?: Model<"Patient">;
  target?: Model<"Appointment">;
  doctors: Model<"Staff">[];
  schedules: Model<"Schedule">[];
  visits: Model<"Appointment">[];
}) {
  const [selection, select] = useState<Selection>({ code: "" });
  const booked = target && isBooked(target.status);
  const moving = booked && target.service?.code ? target : undefined;
  const snapshot = moving?.service;
  const code = booked ? (snapshot?.code ?? "") : selection.code;
  const stepName = booked ? snapshot?.step : selection.step;
  const card = booked ? target.patient : patient?.name;
  const catalog = useRead(booked ? null : JSON.stringify([date, revision]), (signal) =>
    request<ApiOutput<"MIS_ListServices">>(
      "services",
      { method: "GET", anonymous: true, query: { date } },
      signal,
    ),
  );
  const courses = useRead(
    card && (!booked || stepName) ? JSON.stringify([card, revision]) : null,
    (signal) =>
      request<ApiOutput<"MIS_ListCourses">>(
        "courses",
        { method: "GET", query: { patient: card } },
        signal,
      ),
  );
  const course = stepName
    ? courses.data?.items?.find((c) => c.code === code && c.steps?.some((s) => s.name === stepName))
    : undefined;
  const step = course?.steps?.find((s) => s.name === stepName);
  const availability = useRead(
    code
      ? JSON.stringify([
          code,
          date,
          revision,
          moving?.name,
          moving?.etag,
          snapshot?.version ?? selection.accepted?.version,
        ])
      : null,
    async (signal) => {
      const result = moving
        ? await request<ApiOutput<"MIS_GetMoveAvailability">>(
            `${resourceName(moving.name ?? "")}/availability`,
            { method: "GET", query: { date } },
            signal,
          )
        : await request<ApiOutput<"MIS_GetServiceAvailability">>(
            `services/${encodeURIComponent(code)}/availability`,
            { method: "GET", anonymous: true, query: { date } },
            signal,
          );
      // Only resolve display identities here. The public 30-minute grid is never used.
      if (result.items?.some((d) => !d.fullName && d.publicKey)) {
        const directory = await api.publicAvailability(date, signal);
        const names = new Map(directory.items?.map((d) => [d.publicKey, d.fullName]));
        for (const doctor of result.items) {
          if (!doctor.fullName && doctor.publicKey) {
            doctor.fullName = names.get(doctor.publicKey);
          }
        }
      }
      return result;
    },
  );
  const terms = availability.data?.terms;
  const service = terms?.service;
  const previous =
    !moving && selection.accepted && terms && selection.accepted.version !== terms.version
      ? selection.accepted
      : undefined;
  const loading = availability.loading || Boolean(stepName && courses.loading);
  const birth = booked && !target.patient ? target.contactBirthDate : patient?.birthDate;
  const age = birth
    ? Number(date.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(date.slice(5) < birth.slice(5))
    : undefined;
  function restriction() {
    if (!code || loading) {
      return;
    }
    if (availability.error) {
      return availability.error;
    }
    if (stepName && courses.error) {
      return courses.error;
    }
    if (
      stepName &&
      (course?.status !== "ACTIVE" ||
        !step ||
        (moving
          ? step.appointment !== moving.name
          : step.status !== "AVAILABLE" || !step.etag || step.appointment))
    ) {
      return "Шаг недоступен. Перечитайте курс и выберите другой шаг.";
    }
    if (
      snapshot &&
      (terms?.version !== snapshot.version ||
        terms?.price?.durationMinutes !== snapshot.durationMinutes ||
        terms?.price?.priceKopecks !== snapshot.priceKopecks ||
        terms?.price?.currency !== snapshot.currency)
    ) {
      return "Условия переноса не совпадают с исходной записью. Перечитайте расписание.";
    }
    if (service?.code !== code || service.active === false || !terms?.price || !terms.version) {
      return "На выбранную дату нет действующих условий услуги.";
    }
    if (service.requiresReferral && !stepName && !moving) {
      return "Нужно назначение врача. Выберите доступный шаг курса.";
    }
    if (
      age !== undefined &&
      (age < (service.minAge ?? 0) || (service.maxAge && age > service.maxAge))
    ) {
      return "Услуга недоступна по возрасту на дату визита.";
    }
    return undefined;
  }
  const error = restriction();
  const slots = !code
    ? undefined
    : !loading && !error && availability.data
      ? serviceSlots({
          date,
          doctors,
          schedules,
          visits,
          availability: availability.data,
          moving,
          patient: card,
          course,
          step,
        })
      : [];
  const option =
    code && !moving && !error && !previous && !loading && terms?.version
      ? {
          code,
          version: terms.version,
          ...(step ? { step: step.name, stepEtag: step.etag } : {}),
        }
      : undefined;
  return {
    code,
    stepName,
    catalog,
    courses,
    terms,
    previous,
    snapshot,
    select,
    selection,
    slots,
    option,
    loading,
    error,
    valid: (draft: { schedule: string; start: string; end: string }) =>
      !code ||
      (Boolean(moving || option) &&
        !!slots?.some(
          (s) => s.schedule === draft.schedule && s.start === draft.start && s.end === draft.end,
        )),
  };
}

type ReadResult<T> = { data?: T; loading: boolean; error?: string };
export type ServiceState = {
  code: string;
  stepName?: string;
  catalog: ReadResult<ApiOutput<"MIS_ListServices">>;
  courses: ReadResult<ApiOutput<"MIS_ListCourses">>;
  terms?: Model<"ServiceTerms">;
  previous?: Model<"ServiceTerms">;
  snapshot?: Model<"BookedService">;
  select: (selection: Selection) => void;
  loading: boolean;
  error?: string;
};
