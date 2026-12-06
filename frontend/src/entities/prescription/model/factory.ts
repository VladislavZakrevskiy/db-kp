import {
  combine,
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
import type {PrescriptionApi, PrescriptionPageParams} from "../api/prescription-api";
import type {Prescription, PrescriptionPage} from "../types";

export type PrescriptionModel = {
  gate: EventCallable<string>;
  select: EventCallable<string>;
  reset: EventCallable<void>;
  invalidate: EventCallable<void>;
  $encounter: Store<string | null>;
  $selectedName: Store<string | null>;
  $byName: Store<Record<string, Prescription> | null>;
  $selected: Store<Prescription | null>;
  list: QueryModel<PrescriptionPageParams, PrescriptionPage>;
};

const RESOURCE_NAME = /^[a-z][a-z]*\/[\w.~-]+$/i;

export function createPrescriptionModel(
  domain: Domain,
  deps: PrescriptionApi,
): PrescriptionModel {
  return withRegion(domain, () => {
    const reset = createEvent({domain});
    const invalidate = createEvent({domain});
    const gate = createEvent<string>({domain});
    const select = createEvent<string>({domain});

    const $encounter = createStore<string | null>(null, {domain}).reset(reset);
    const $selectedName = createStore<string | null>(null, {domain}).reset(reset);

    sample({clock: gate, filter: (name) => RESOURCE_NAME.test(name), target: $encounter});
    sample({clock: select, filter: (name) => RESOURCE_NAME.test(name), target: $selectedName});

    const list = createQuery<PrescriptionPageParams, PrescriptionPage>({
      loadFx: createEffect<LoadParams<PrescriptionPageParams>, PrescriptionPage, Error>({
        domain,
        handler: ({params, signal}) => deps.list(params, signal),
      }),
      getKey: (params) => `${params.encounter}|${params.pageToken ?? ""}`,
      invalidate,
      reset,
    });

    sample({
      clock: gate,
      filter: (name) => RESOURCE_NAME.test(name),
      fn: (name) => ({encounter: name, pageToken: null}),
      target: list.refresh,
    });

    const $byName = list.$cache.map((cache) => {
      const pages = Object.values(cache);

      if (pages.length === 0) {
        return null;
      }

      const byName: Record<string, Prescription> = {};

      for (const page of pages) {
        for (const item of page.items) {
          byName[item.name] = item;
        }
      }

      return byName;
    });

    const $selected = combine($selectedName, $byName, (name, byName) =>
      name && byName ? (byName[name] ?? null) : null,
    );

    return {
      gate,
      select,
      reset,
      invalidate,
      $encounter,
      $selectedName,
      $byName,
      $selected,
      list,
    };
  });
}
