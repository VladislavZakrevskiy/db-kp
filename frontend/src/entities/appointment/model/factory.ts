import {
  createEffect,
  createEvent,
  createStore,
  type Domain,
  type EventCallable,
  sample,
  type Store,
} from "effector";

import { createFailedEffectsMap, type FailedEffectsMap } from "../../../shared/effector/failed";
import { createPaginatedList } from "../../../shared/effector/pagination";
import { createPendingEffectsMap, type PendingEffectsMap } from "../../../shared/effector/pending";
import type { AppointmentApi } from "../api/appointment-api";
import type {
  Appointment,
  AppointmentFilter,
  AppointmentListQuery,
  AppointmentPage,
} from "../types";

const PAGE_SIZE = 25;
const EMPTY_FILTER: AppointmentFilter = {};

export type AppointmentModelDeps = {
  api: AppointmentApi;
};

export type AppointmentModel = {
  $items: Store<Appointment[] | null>;
  $error: Store<Error | null>;
  $hasNext: Store<boolean>;
  $isPending: Store<boolean>;
  reload: EventCallable<void>;
  next: EventCallable<void>;
  retry: EventCallable<void>;
  remove: EventCallable<PropertyKey>;
  update: EventCallable<{ key: PropertyKey; item: Partial<Appointment> }>;
  gate: EventCallable<AppointmentFilter>;
  reset: EventCallable<void>;
  $params: Store<AppointmentFilter | null>;
  $pendings: Store<PendingEffectsMap>;
  $errors: Store<FailedEffectsMap<Error>>;
};

export function createAppointmentModel(
  domain: Domain,
  deps: AppointmentModelDeps,
): AppointmentModel {
  const gate = createEvent<AppointmentFilter>({ domain });
  const reset = createEvent({ domain });

  const $params = createStore<AppointmentFilter | null>(null, { domain });
  sample({ clock: gate, fn: (params) => ({ ...params }), target: $params });
  sample({ clock: reset, fn: () => null, target: $params });

  const loadFx = createEffect<AppointmentListQuery, AppointmentPage, Error>({
    domain,
    handler: (params) => deps.api.list(params),
  });

  const keyOf = (params: AppointmentListQuery): string =>
    [params.doctor, params.patient, params.startsAt, params.endsAt, params.status]
      .map((value) => value ?? "")
      .join("|");

  const list = createPaginatedList<
    Appointment,
    AppointmentFilter,
    AppointmentListQuery,
    AppointmentPage,
    Error
  >({
    clock: [$params],
    reset: [reset, { clock: gate, mode: "soft" }],
    effectFx: loadFx,
    $source: $params.map((params) => params ?? EMPTY_FILTER),
    $filter: $params.map((params) => params !== null),
    getRequestParams: (params, prev) => ({
      ...params,
      pageSize: PAGE_SIZE,
      pageToken: prev?.result.nextPageToken,
    }),
    getIsLoaded: (response) => !response.nextPageToken,
    getItems: (response) => response.items ?? [],
    getUniqKey: (appointment) => appointment.name ?? "",
  });

  const $pendings = createPendingEffectsMap({
    domain,
    effectFx: loadFx,
    getKey: keyOf,
    reset: [reset],
  });

  const $errors = createFailedEffectsMap({
    domain,
    effectFx: loadFx,
    getKey: keyOf,
    reset: [reset],
  });

  return { ...list, gate, reset, $params, $pendings, $errors };
}
