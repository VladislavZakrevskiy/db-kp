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
import { transferChanged } from "../../../shared/contracts";
import { createFailedEffectsMap, type FailedEffectsMap } from "../../../shared/effector/failed";
import { createPendingEffectsMap, type PendingEffectsMap } from "../../../shared/effector/pending";
import type { TransferCommands } from "./commands";

export type TransferEncounterParams = {
  name: string;
  body: ApiBody<"MIS_TransferEncounter">;
};

export type TransferEncounterResult = ApiOutput<"MIS_TransferEncounter">;

export type TransferReferralParams = {
  name: string;
  body: ApiBody<"MIS_TransferReferral">;
};

export type TransferReferralResult = ApiOutput<"MIS_TransferReferral">;

export type TransferModelDeps = {
  commands: TransferCommands;
};

export type TransferPendings = {
  encounter: PendingEffectsMap;
  referral: PendingEffectsMap;
};

export type TransferErrors = {
  encounter: FailedEffectsMap<Error>;
  referral: FailedEffectsMap<Error>;
};

export type TransferModel = {
  reset: EventCallable<void>;
  transferEncounterFx: Effect<TransferEncounterParams, TransferEncounterResult, Error>;
  transferReferralFx: Effect<TransferReferralParams, TransferReferralResult, Error>;
  $pendings: Store<TransferPendings>;
  $errors: Store<TransferErrors>;
  $isPending: Store<boolean>;
  $error: Store<Error | null>;
};

export function createTransferModel(
  domain: Domain,
  deps: TransferModelDeps,
): TransferModel {
  const reset = createEvent({ domain });

  const transferEncounterFx = createEffect<
    TransferEncounterParams,
    TransferEncounterResult,
    Error
  >({
    domain,
    handler: ({ name, body }) => deps.commands.encounter(name, body),
  });
  const transferReferralFx = createEffect<
    TransferReferralParams,
    TransferReferralResult,
    Error
  >({
    domain,
    handler: ({ name, body }) => deps.commands.referral(name, body),
  });

  const track = <TParams, TDone>(
    effectFx: Effect<TParams, TDone, Error>,
    getKey: (params: TParams) => string,
  ) => ({
    $pendings: createPendingEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
    $errors: createFailedEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
  });

  const encounter = track(transferEncounterFx, (params) => params.name);
  const referral = track(transferReferralFx, (params) => params.name);

  const $pendings = combine({
    encounter: encounter.$pendings,
    referral: referral.$pendings,
  });
  const $errors = combine({
    encounter: encounter.$errors,
    referral: referral.$errors,
  });
  const $isPending = $pendings.map((maps) =>
    Object.values(maps).some((map) => Object.values(map).some(Boolean)),
  );
  const $error = $errors.map(
    (maps) =>
      Object.values(maps).flatMap((map) => Object.values(map)).find(Boolean) ?? null,
  );

  sample({ clock: transferEncounterFx.doneData, target: transferChanged });
  sample({ clock: transferReferralFx.doneData, target: transferChanged });

  return {
    reset,
    transferEncounterFx,
    transferReferralFx,
    $pendings,
    $errors,
    $isPending,
    $error,
  };
}
