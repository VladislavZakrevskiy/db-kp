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
import type {ResultApi, ResultPageParams, ReviewPageParams} from "../api/result-api";
import type {ResultPage, ResultVersion, Review, ReviewPage} from "../types";

export type ResultKey = {
  referral: string;
  version: number | null;
};

export type ResultModel = {
  gate: EventCallable<ResultKey>;
  reviewGate: EventCallable<string>;
  reset: EventCallable<void>;
  invalidate: EventCallable<void>;
  $key: Store<ResultKey | null>;
  $versions: Store<ResultVersion[] | null>;
  $current: Store<ResultVersion | null>;
  $reviewResult: Store<string | null>;
  $reviews: Store<Review[] | null>;
  results: QueryModel<ResultPageParams, ResultPage>;
  reviews: QueryModel<ReviewPageParams, ReviewPage>;
};

const RESOURCE_NAME = /^[a-z][a-z]*\/[\w.~-]+$/i;

function isResultKey(value: ResultKey): boolean {
  if (!RESOURCE_NAME.test(value.referral)) {
    return false;
  }

  return value.version === null || (Number.isInteger(value.version) && value.version > 0);
}

function versionsFor(
  cache: Record<string, ResultPage>,
  referral: string,
): ResultVersion[] | null {
  const pages = Object.entries(cache).filter(([key]) => key.startsWith(`${referral}|`));

  if (pages.length === 0) {
    return null;
  }

  const byName = new Map<string, ResultVersion>();

  for (const [, page] of pages) {
    for (const item of page.items) {
      if (item.version === null) {
        continue;
      }

      byName.set(item.name, {version: item.version, result: item});
    }
  }

  return [...byName.values()].sort((left, right) => right.version - left.version);
}

function pickVersion(versions: ResultVersion[] | null, version: number | null): ResultVersion | null {
  if (!versions || versions.length === 0) {
    return null;
  }

  if (version === null) {
    return versions[0] ?? null;
  }

  return versions.find((item) => item.version === version) ?? null;
}

function reviewsFor(cache: Record<string, ReviewPage>, result: string): Review[] | null {
  const pages = Object.entries(cache).filter(([key]) => key.startsWith(`${result}|`));

  if (pages.length === 0) {
    return null;
  }

  const byName = new Map<string, Review>();

  for (const [, page] of pages) {
    for (const item of page.items) {
      byName.set(item.name, item);
    }
  }

  return [...byName.values()].sort(
    (left, right) => (right.version ?? 0) - (left.version ?? 0),
  );
}

export function createResultModel(domain: Domain, deps: ResultApi): ResultModel {
  return withRegion(domain, () => {
    const reset = createEvent({domain});
    const invalidate = createEvent({domain});
    const gate = createEvent<ResultKey>({domain});
    const reviewGate = createEvent<string>({domain});

    const $key = createStore<ResultKey | null>(null, {domain}).reset(reset);
    const $reviewResult = createStore<string | null>(null, {domain}).reset(reset);

    sample({clock: gate, filter: isResultKey, target: $key});
    sample({
      clock: reviewGate,
      filter: (result) => RESOURCE_NAME.test(result),
      target: $reviewResult,
    });

    const results = createQuery<ResultPageParams, ResultPage>({
      loadFx: createEffect<LoadParams<ResultPageParams>, ResultPage, Error>({
        domain,
        handler: ({params, signal}) => deps.versions(params, signal),
      }),
      getKey: (params) => `${params.referral}|${params.pageToken ?? ""}`,
      invalidate,
      reset,
    });

    const reviews = createQuery<ReviewPageParams, ReviewPage>({
      loadFx: createEffect<LoadParams<ReviewPageParams>, ReviewPage, Error>({
        domain,
        handler: ({params, signal}) => deps.reviews(params, signal),
      }),
      getKey: (params) => `${params.result}|${params.pageToken ?? ""}`,
      invalidate,
      reset,
    });

    sample({
      clock: gate,
      filter: isResultKey,
      fn: (key) => ({referral: key.referral, pageToken: null}),
      target: results.refresh,
    });
    sample({
      clock: reviewGate,
      filter: (result) => RESOURCE_NAME.test(result),
      fn: (result) => ({result, pageToken: null}),
      target: reviews.refresh,
    });

    const $versions = combine($key, results.$cache, (key, cache) =>
      key ? versionsFor(cache, key.referral) : null,
    );

    const $current = combine($key, $versions, (key, versions) =>
      key ? pickVersion(versions, key.version) : null,
    );

    const $reviews = combine($reviewResult, reviews.$cache, (result, cache) =>
      result ? reviewsFor(cache, result) : null,
    );

    return {
      gate,
      reviewGate,
      reset,
      invalidate,
      $key,
      $versions,
      $current,
      $reviewResult,
      $reviews,
      results,
      reviews,
    };
  });
}
