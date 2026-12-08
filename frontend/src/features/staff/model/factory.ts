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
import { staffChanged } from "../../../shared/contracts";
import { createFailedEffectsMap, type FailedEffectsMap } from "../../../shared/effector/failed";
import { createPendingEffectsMap, type PendingEffectsMap } from "../../../shared/effector/pending";
import type { StaffCommands } from "./commands";

export type StaffCreateBody = ApiBody<"MIS_CreateStaff">;
export type StaffCreateResult = ApiOutput<"MIS_CreateStaff">;

export type StaffUpdateParams = {
  name: string;
  body: ApiBody<"MIS_UpdateStaff">;
};

export type StaffUpdateResult = ApiOutput<"MIS_UpdateStaff">;

export type StaffDisableParams = {
  name: string;
  body: ApiBody<"MIS_DisableStaff">;
};

export type StaffDisableResult = ApiOutput<"MIS_DisableStaff">;

export type StaffCommandModelDeps = {
  commands: StaffCommands;
};

export type StaffPendings = {
  create: PendingEffectsMap;
  update: PendingEffectsMap;
  disable: PendingEffectsMap;
};

export type StaffErrors = {
  create: FailedEffectsMap<Error>;
  update: FailedEffectsMap<Error>;
  disable: FailedEffectsMap<Error>;
};

export type StaffCommandModel = {
  reset: EventCallable<void>;
  createFx: Effect<StaffCreateBody, StaffCreateResult, Error>;
  updateFx: Effect<StaffUpdateParams, StaffUpdateResult, Error>;
  disableFx: Effect<StaffDisableParams, StaffDisableResult, Error>;
  $pendings: Store<StaffPendings>;
  $errors: Store<StaffErrors>;
  $isPending: Store<boolean>;
  $error: Store<Error | null>;
};

export function createStaffCommandModel(
  domain: Domain,
  deps: StaffCommandModelDeps,
): StaffCommandModel {
  const reset = createEvent({ domain });

  const createFx = createEffect<StaffCreateBody, StaffCreateResult, Error>({
    domain,
    handler: (body) => deps.commands.create(body),
  });
  const updateFx = createEffect<StaffUpdateParams, StaffUpdateResult, Error>({
    domain,
    handler: ({ name, body }) => deps.commands.update(name, body),
  });
  const disableFx = createEffect<StaffDisableParams, StaffDisableResult, Error>({
    domain,
    handler: ({ name, body }) => deps.commands.disable(name, body),
  });

  const track = <TParams, TDone>(
    effectFx: Effect<TParams, TDone, Error>,
    getKey: (params: TParams) => string,
  ) => ({
    $pendings: createPendingEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
    $errors: createFailedEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
  });

  const create = track(createFx, (params) => params.resource?.login ?? "create");
  const update = track(updateFx, (params) => params.name);
  const disable = track(disableFx, (params) => params.name);

  const $pendings = combine({
    create: create.$pendings,
    update: update.$pendings,
    disable: disable.$pendings,
  });
  const $errors = combine({
    create: create.$errors,
    update: update.$errors,
    disable: disable.$errors,
  });
  const $isPending = $pendings.map((maps) =>
    Object.values(maps).some((map) => Object.values(map).some(Boolean)),
  );
  const $error = $errors.map(
    (maps) =>
      Object.values(maps).flatMap((map) => Object.values(map)).find(Boolean) ?? null,
  );

  sample({ clock: createFx.doneData, target: staffChanged });
  sample({ clock: updateFx.doneData, target: staffChanged });
  sample({ clock: disableFx.doneData, target: staffChanged });

  return {
    reset,
    createFx,
    updateFx,
    disableFx,
    $pendings,
    $errors,
    $isPending,
    $error,
  };
}
