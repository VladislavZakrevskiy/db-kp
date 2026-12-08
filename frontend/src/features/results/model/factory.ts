import {
  combine,
  createEffect,
  createEvent,
  type Domain,
  type Effect,
  type EventCallable,
  sample,
  type Store,
} from "effector";

import type { ApiBody, ApiOutput } from "../../../shared/api/mis";
import { resultCreated, reviewCreated } from "../../../shared/contracts";
import { createFailedEffectsMap, type FailedEffectsMap } from "../../../shared/effector/failed";
import { createPendingEffectsMap, type PendingEffectsMap } from "../../../shared/effector/pending";
import type { ResultsCommands } from "./commands";

export type ResultsCreateBody = ApiBody<"MIS_CreateResult">;
export type ResultsCreateResult = ApiOutput<"MIS_CreateResult">;
export type ReviewCreateBody = ApiBody<"MIS_CreateReview">;
export type ReviewCreateResult = ApiOutput<"MIS_CreateReview">;

export type ResultsCommandModelDeps = {
  commands: ResultsCommands;
};

export type ResultsPendings = {
  createResult: PendingEffectsMap;
  createReview: PendingEffectsMap;
};

export type ResultsErrors = {
  createResult: FailedEffectsMap<Error>;
  createReview: FailedEffectsMap<Error>;
};

export type ResultsCommandModel = {
  reset: EventCallable<void>;
  createResultFx: Effect<ResultsCreateBody, ResultsCreateResult, Error>;
  createReviewFx: Effect<ReviewCreateBody, ReviewCreateResult, Error>;
  $pendings: Store<ResultsPendings>;
  $errors: Store<ResultsErrors>;
  $isPending: Store<boolean>;
  $error: Store<Error | null>;
};

export function createResultsCommandModel(
  domain: Domain,
  deps: ResultsCommandModelDeps,
): ResultsCommandModel {
  const reset = createEvent({ domain });

  const createResultFx = createEffect<ResultsCreateBody, ResultsCreateResult, Error>({
    domain,
    handler: (body) => deps.commands.createResult(body),
  });
  const createReviewFx = createEffect<ReviewCreateBody, ReviewCreateResult, Error>({
    domain,
    handler: (body) => deps.commands.createReview(body),
  });

  const track = <TParams, TDone>(
    effectFx: Effect<TParams, TDone, Error>,
    getKey: (params: TParams) => string,
  ) => ({
    $pendings: createPendingEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
    $errors: createFailedEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
  });

  const createResult = track(
    createResultFx,
    (params) => params.resource?.referral ?? "result",
  );
  const createReview = track(
    createReviewFx,
    (params) => params.resource?.result ?? "review",
  );

  const $pendings = combine({
    createResult: createResult.$pendings,
    createReview: createReview.$pendings,
  });
  const $errors = combine({
    createResult: createResult.$errors,
    createReview: createReview.$errors,
  });
  const $isPending = $pendings.map((maps) =>
    Object.values(maps).some((map) => Object.values(map).some(Boolean)),
  );
  const $error = $errors.map(
    (maps) =>
      Object.values(maps).flatMap((map) => Object.values(map)).find(Boolean) ?? null,
  );

  sample({ clock: createResultFx.doneData, target: resultCreated });
  sample({ clock: createReviewFx.doneData, target: reviewCreated });

  return {
    reset,
    createResultFx,
    createReviewFx,
    $pendings,
    $errors,
    $isPending,
    $error,
  };
}
