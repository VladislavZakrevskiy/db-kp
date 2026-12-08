import {
  createEffect,
  createEvent,
  type Domain,
  type EventCallable,
  sample,
  type Store,
  type Unit,
} from "effector";

import { type PendingEffectsMap } from "../../../shared/effector/pending";
import { createQuery, type LoadParams, type QueryModel } from "../../../shared/effector/query";
import type { StaffApi } from "../api/staff-api";
import type { StaffPage, StaffQuery } from "../types";

const PAGE_SIZE = 25;

export type StaffModelDeps = {
  api: StaffApi;
  invalidate?: Unit<unknown>;
};

export type StaffModel = QueryModel<StaffQuery, StaffPage> & {
  gate: EventCallable<StaffQuery>;
  $pendings: Store<PendingEffectsMap>;
};

export function createStaffModel(domain: Domain, deps: StaffModelDeps): StaffModel {
  const gate = createEvent<StaffQuery>({ domain });
  const reset = createEvent({ domain });
  const invalidate = deps.invalidate ?? createEvent<unknown>({ domain });

  const loadFx = createEffect<LoadParams<StaffQuery>, StaffPage, Error>({
    domain,
    handler: ({ params, signal }) =>
      deps.api.list({ ...params, pageSize: PAGE_SIZE }, signal),
  });

  const query = createQuery({
    loadFx,
    getKey: (params) => [params.role ?? "", params.activeOnly ?? ""].join("|"),
    invalidate,
    reset,
  });

  sample({ clock: gate, target: query.refresh });

  return { ...query, gate, $pendings: query.$pending };
}
