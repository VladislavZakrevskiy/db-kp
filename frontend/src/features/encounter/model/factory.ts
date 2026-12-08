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
import {
  encounterChanged,
  orderChanged,
  recordSaved,
} from "../../../shared/contracts";
import { createFailedEffectsMap, type FailedEffectsMap } from "../../../shared/effector/failed";
import { createPendingEffectsMap, type PendingEffectsMap } from "../../../shared/effector/pending";
import type { EncounterCommands } from "./commands";

export type EncounterStartParams = {
  name: string;
  body: ApiBody<"MIS_StartAppointment">;
};

export type EncounterStartResult = ApiOutput<"MIS_StartAppointment">;
export type EncounterSaveRecordBody = ApiBody<"MIS_CreateRecord">;
export type EncounterSaveRecordResult = ApiOutput<"MIS_CreateRecord">;

export type EncounterCompleteParams = {
  name: string;
  body: ApiBody<"MIS_CompleteEncounter">;
};

export type EncounterCompleteResult = ApiOutput<"MIS_CompleteEncounter">;
export type EncounterPrescriptionBody = ApiBody<"MIS_CreatePrescription">;
export type EncounterPrescriptionResult = ApiOutput<"MIS_CreatePrescription">;

export type EncounterCancelPrescriptionParams = {
  name: string;
  body: ApiBody<"MIS_CancelPrescription">;
};

export type EncounterCancelPrescriptionResult = ApiOutput<"MIS_CancelPrescription">;
export type EncounterReferralBody = ApiBody<"MIS_CreateReferral">;
export type EncounterReferralResult = ApiOutput<"MIS_CreateReferral">;

export type EncounterCancelReferralParams = {
  name: string;
  body: ApiBody<"MIS_CancelReferral">;
};

export type EncounterCancelReferralResult = ApiOutput<"MIS_CancelReferral">;

export type EncounterCommandModelDeps = {
  commands: EncounterCommands;
};

export type EncounterPendings = {
  start: PendingEffectsMap;
  saveRecord: PendingEffectsMap;
  complete: PendingEffectsMap;
  createPrescription: PendingEffectsMap;
  cancelPrescription: PendingEffectsMap;
  createReferral: PendingEffectsMap;
  cancelReferral: PendingEffectsMap;
};

export type EncounterErrors = {
  start: FailedEffectsMap<Error>;
  saveRecord: FailedEffectsMap<Error>;
  complete: FailedEffectsMap<Error>;
  createPrescription: FailedEffectsMap<Error>;
  cancelPrescription: FailedEffectsMap<Error>;
  createReferral: FailedEffectsMap<Error>;
  cancelReferral: FailedEffectsMap<Error>;
};

export type EncounterCommandModel = {
  reset: EventCallable<void>;
  startFx: Effect<EncounterStartParams, EncounterStartResult, Error>;
  saveRecordFx: Effect<EncounterSaveRecordBody, EncounterSaveRecordResult, Error>;
  completeFx: Effect<EncounterCompleteParams, EncounterCompleteResult, Error>;
  createPrescriptionFx: Effect<
    EncounterPrescriptionBody,
    EncounterPrescriptionResult,
    Error
  >;
  cancelPrescriptionFx: Effect<
    EncounterCancelPrescriptionParams,
    EncounterCancelPrescriptionResult,
    Error
  >;
  createReferralFx: Effect<EncounterReferralBody, EncounterReferralResult, Error>;
  cancelReferralFx: Effect<
    EncounterCancelReferralParams,
    EncounterCancelReferralResult,
    Error
  >;
  $pendings: Store<EncounterPendings>;
  $errors: Store<EncounterErrors>;
  $isPending: Store<boolean>;
  $error: Store<Error | null>;
};

export function createEncounterCommandModel(
  domain: Domain,
  deps: EncounterCommandModelDeps,
): EncounterCommandModel {
  const reset = createEvent({ domain });

  const startFx = createEffect<EncounterStartParams, EncounterStartResult, Error>({
    domain,
    handler: ({ name, body }) => deps.commands.start(name, body),
  });
  const saveRecordFx = createEffect<
    EncounterSaveRecordBody,
    EncounterSaveRecordResult,
    Error
  >({
    domain,
    handler: (body) => deps.commands.saveRecord(body),
  });
  const completeFx = createEffect<
    EncounterCompleteParams,
    EncounterCompleteResult,
    Error
  >({
    domain,
    handler: ({ name, body }) => deps.commands.complete(name, body),
  });
  const createPrescriptionFx = createEffect<
    EncounterPrescriptionBody,
    EncounterPrescriptionResult,
    Error
  >({
    domain,
    handler: (body) => deps.commands.createPrescription(body),
  });
  const cancelPrescriptionFx = createEffect<
    EncounterCancelPrescriptionParams,
    EncounterCancelPrescriptionResult,
    Error
  >({
    domain,
    handler: ({ name, body }) => deps.commands.cancelPrescription(name, body),
  });
  const createReferralFx = createEffect<
    EncounterReferralBody,
    EncounterReferralResult,
    Error
  >({
    domain,
    handler: (body) => deps.commands.createReferral(body),
  });
  const cancelReferralFx = createEffect<
    EncounterCancelReferralParams,
    EncounterCancelReferralResult,
    Error
  >({
    domain,
    handler: ({ name, body }) => deps.commands.cancelReferral(name, body),
  });

  const track = <TParams, TDone>(
    effectFx: Effect<TParams, TDone, Error>,
    getKey: (params: TParams) => string,
  ) => ({
    $pendings: createPendingEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
    $errors: createFailedEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
  });

  const start = track(startFx, (params) => params.name);
  const saveRecord = track(
    saveRecordFx,
    (params) => params.resource?.encounter ?? params.resource?.name ?? "record",
  );
  const complete = track(completeFx, (params) => params.name);
  const createPrescription = track(
    createPrescriptionFx,
    (params) => params.resource?.encounter ?? "prescription",
  );
  const cancelPrescription = track(cancelPrescriptionFx, (params) => params.name);
  const createReferral = track(
    createReferralFx,
    (params) => params.resource?.encounter ?? "referral",
  );
  const cancelReferral = track(cancelReferralFx, (params) => params.name);

  const $pendings = combine({
    start: start.$pendings,
    saveRecord: saveRecord.$pendings,
    complete: complete.$pendings,
    createPrescription: createPrescription.$pendings,
    cancelPrescription: cancelPrescription.$pendings,
    createReferral: createReferral.$pendings,
    cancelReferral: cancelReferral.$pendings,
  });
  const $errors = combine({
    start: start.$errors,
    saveRecord: saveRecord.$errors,
    complete: complete.$errors,
    createPrescription: createPrescription.$errors,
    cancelPrescription: cancelPrescription.$errors,
    createReferral: createReferral.$errors,
    cancelReferral: cancelReferral.$errors,
  });
  const $isPending = $pendings.map((maps) =>
    Object.values(maps).some((map) => Object.values(map).some(Boolean)),
  );
  const $error = $errors.map(
    (maps) =>
      Object.values(maps).flatMap((map) => Object.values(map)).find(Boolean) ?? null,
  );

  sample({ clock: startFx.doneData, target: encounterChanged });
  sample({ clock: completeFx.doneData, target: encounterChanged });
  sample({ clock: saveRecordFx.doneData, target: recordSaved });
  sample({ clock: createPrescriptionFx.doneData, target: orderChanged });
  sample({ clock: cancelPrescriptionFx.doneData, target: orderChanged });
  sample({ clock: createReferralFx.doneData, target: orderChanged });
  sample({ clock: cancelReferralFx.doneData, target: orderChanged });

  return {
    reset,
    startFx,
    saveRecordFx,
    completeFx,
    createPrescriptionFx,
    cancelPrescriptionFx,
    createReferralFx,
    cancelReferralFx,
    $pendings,
    $errors,
    $isPending,
    $error,
  };
}
