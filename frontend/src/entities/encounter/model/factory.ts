import {
  createEffect,
  createEvent,
  createStore,
  type Domain,
  type EventCallable,
  sample,
  type Store,
  withRegion,
} from "effector";

import {createQuery, type LoadParams, type QueryModel} from "../../../shared/effector/query";
import type {PrescriptionPage} from "../../prescription";
import type {ReferralPage} from "../../referral";
import type {EncounterApi, EncounterPageParams} from "../api/encounter-api";
import type {Encounter, EncounterRecordPage} from "../types";

export type EncounterModel = {
  gate: EventCallable<string>;
  reset: EventCallable<void>;
  invalidate: EventCallable<void>;
  $name: Store<string | null>;
  detail: QueryModel<{name: string}, Encounter>;
  records: QueryModel<EncounterPageParams, EncounterRecordPage>;
  prescriptions: QueryModel<EncounterPageParams, PrescriptionPage>;
  referrals: QueryModel<EncounterPageParams, ReferralPage>;
};

const RESOURCE_NAME = /^[a-z][a-z]*\/[\w.~-]+$/i;

function pageKey(params: EncounterPageParams): string {
  return `${params.encounter}|${params.pageToken ?? ""}`;
}

export function createEncounterModel(domain: Domain, deps: EncounterApi): EncounterModel {
  return withRegion(domain, () => {
    const reset = createEvent({domain});
    const invalidate = createEvent({domain});
    const gate = createEvent<string>({domain});

    const $name = createStore<string | null>(null, {domain}).reset(reset);
    const validGate = sample({clock: gate, filter: (name) => RESOURCE_NAME.test(name)});
    sample({clock: validGate, target: $name});

    const detail = createQuery<{name: string}, Encounter>({
      loadFx: createEffect<LoadParams<{name: string}>, Encounter, Error>({
        domain,
        handler: ({params, signal}) => deps.load(params.name, signal),
      }),
      getKey: (params) => params.name,
      invalidate,
      reset,
    });

    const records = createQuery<EncounterPageParams, EncounterRecordPage>({
      loadFx: createEffect<LoadParams<EncounterPageParams>, EncounterRecordPage, Error>({
        domain,
        handler: ({params, signal}) => deps.records(params, signal),
      }),
      getKey: pageKey,
      invalidate,
      reset,
    });

    const prescriptions = createQuery<EncounterPageParams, PrescriptionPage>({
      loadFx: createEffect<LoadParams<EncounterPageParams>, PrescriptionPage, Error>({
        domain,
        handler: ({params, signal}) => deps.prescriptions(params, signal),
      }),
      getKey: pageKey,
      invalidate,
      reset,
    });

    const referrals = createQuery<EncounterPageParams, ReferralPage>({
      loadFx: createEffect<LoadParams<EncounterPageParams>, ReferralPage, Error>({
        domain,
        handler: ({params, signal}) => deps.referrals(params, signal),
      }),
      getKey: pageKey,
      invalidate,
      reset,
    });

    sample({clock: validGate, fn: (name) => ({name}), target: detail.refresh});
    sample({
      clock: validGate,
      fn: (name) => ({encounter: name, pageToken: null}),
      target: records.refresh,
    });
    sample({
      clock: validGate,
      fn: (name) => ({encounter: name, pageToken: null}),
      target: prescriptions.refresh,
    });
    sample({
      clock: validGate,
      fn: (name) => ({encounter: name, pageToken: null}),
      target: referrals.refresh,
    });

    return {gate, reset, invalidate, $name, detail, records, prescriptions, referrals};
  });
}
