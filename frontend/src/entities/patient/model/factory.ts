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
import type { PatientApi } from "../api/patient-api";
import type { PatientPage, PatientQuery } from "../types";

const PAGE_SIZE = 25;

export type PatientModelDeps = {
  api: PatientApi;
  invalidate?: Unit<unknown>;
};

export type PatientModel = QueryModel<PatientQuery, PatientPage> & {
  gate: EventCallable<PatientQuery>;
  $pendings: Store<PendingEffectsMap>;
};

export function createPatientModel(domain: Domain, deps: PatientModelDeps): PatientModel {
  const gate = createEvent<PatientQuery>({ domain });
  const reset = createEvent({ domain });
  const invalidate = deps.invalidate ?? createEvent<unknown>({ domain });

  const loadFx = createEffect<LoadParams<PatientQuery>, PatientPage, Error>({
    domain,
    handler: ({ params, signal }) =>
      deps.api.list({ ...params, pageSize: PAGE_SIZE }, signal),
  });

  const query = createQuery({
    loadFx,
    getKey: (params) =>
      [params.query ?? "", params.birthDate ?? "", params.identityRef ?? ""].join("|"),
    invalidate,
    reset,
  });

  sample({ clock: gate, target: query.refresh });

  return { ...query, gate, $pendings: query.$pending };
}
