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
import type {ResultPage} from "../../result";
import type {ReferralApi, ReferralResultsParams} from "../api/referral-api";
import type {Referral} from "../types";

export type ReferralModel = {
  gate: EventCallable<string>;
  reset: EventCallable<void>;
  invalidate: EventCallable<void>;
  $name: Store<string | null>;
  $referral: Store<Referral | null>;
  $results: Store<ResultPage["items"] | null>;
  detail: QueryModel<{name: string}, Referral>;
  results: QueryModel<ReferralResultsParams, ResultPage>;
};

const RESOURCE_NAME = /^[a-z][a-z]*\/[\w.~-]+$/i;

function resultsFor(cache: Record<string, ResultPage>, referral: string): ResultPage["items"] | null {
  const pages = Object.entries(cache).filter(([key]) => key.startsWith(`${referral}|`));

  if (pages.length === 0) {
    return null;
  }

  const byName = new Map<string, ResultPage["items"][number]>();

  for (const [, page] of pages) {
    for (const item of page.items) {
      byName.set(item.name, item);
    }
  }

  return [...byName.values()];
}

export function createReferralModel(domain: Domain, deps: ReferralApi): ReferralModel {
  return withRegion(domain, () => {
    const reset = createEvent({domain});
    const invalidate = createEvent({domain});
    const gate = createEvent<string>({domain});

    const $name = createStore<string | null>(null, {domain}).reset(reset);
    sample({clock: gate, filter: (name) => RESOURCE_NAME.test(name), target: $name});

    const detail = createQuery<{name: string}, Referral>({
      loadFx: createEffect<LoadParams<{name: string}>, Referral, Error>({
        domain,
        handler: ({params, signal}) => deps.load(params.name, signal),
      }),
      getKey: (params) => params.name,
      invalidate,
      reset,
    });

    const results = createQuery<ReferralResultsParams, ResultPage>({
      loadFx: createEffect<LoadParams<ReferralResultsParams>, ResultPage, Error>({
        domain,
        handler: ({params, signal}) => deps.results(params, signal),
      }),
      getKey: (params) => `${params.referral}|${params.pageToken ?? ""}`,
      invalidate,
      reset,
    });

    sample({
      clock: gate,
      filter: (name) => RESOURCE_NAME.test(name),
      fn: (name) => ({name}),
      target: detail.refresh,
    });
    sample({
      clock: gate,
      filter: (name) => RESOURCE_NAME.test(name),
      fn: (name) => ({referral: name, pageToken: null}),
      target: results.refresh,
    });

    const $referral = combine($name, detail.$cache, (name, cache) =>
      name ? (cache[name] ?? null) : null,
    );

    const $results = combine($name, results.$cache, (name, cache) =>
      name ? resultsFor(cache, name) : null,
    );

    return {
      gate,
      reset,
      invalidate,
      $name,
      $referral,
      $results,
      detail,
      results,
    };
  });
}
