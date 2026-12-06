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
import type { ScheduleApi } from "../api/schedule-api";
import type {
  Schedule,
  ScheduleFilter,
  ScheduleListQuery,
  SchedulePage,
} from "../types";

const PAGE_SIZE = 25;
const EMPTY_FILTER: ScheduleFilter = {};

export type ScheduleModelDeps = {
  api: ScheduleApi;
};

export type ScheduleModel = {
  $items: Store<Schedule[] | null>;
  $error: Store<Error | null>;
  $hasNext: Store<boolean>;
  $isPending: Store<boolean>;
  reload: EventCallable<void>;
  next: EventCallable<void>;
  retry: EventCallable<void>;
  remove: EventCallable<PropertyKey>;
  update: EventCallable<{ key: PropertyKey; item: Partial<Schedule> }>;
  gate: EventCallable<ScheduleFilter>;
  reset: EventCallable<void>;
  $params: Store<ScheduleFilter | null>;
  $pendings: Store<PendingEffectsMap>;
  $errors: Store<FailedEffectsMap<Error>>;
};

export function createScheduleModel(
  domain: Domain,
  deps: ScheduleModelDeps,
): ScheduleModel {
  const gate = createEvent<ScheduleFilter>({ domain });
  const reset = createEvent({ domain });

  const $params = createStore<ScheduleFilter | null>(null, { domain });
  sample({ clock: gate, fn: (params) => ({ ...params }), target: $params });
  sample({ clock: reset, fn: () => null, target: $params });

  const loadFx = createEffect<ScheduleListQuery, SchedulePage, Error>({
    domain,
    handler: (params) => deps.api.list(params),
  });

  const keyOf = (params: ScheduleListQuery): string =>
    [params.doctor, params.startsAt, params.endsAt].map((value) => value ?? "").join("|");

  const list = createPaginatedList<
    Schedule,
    ScheduleFilter,
    ScheduleListQuery,
    SchedulePage,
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
    getUniqKey: (schedule) => schedule.name ?? "",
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
