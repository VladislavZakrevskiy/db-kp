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
import { appointmentChanged } from "../../../shared/contracts";
import { createFailedEffectsMap, type FailedEffectsMap } from "../../../shared/effector/failed";
import { createPendingEffectsMap, type PendingEffectsMap } from "../../../shared/effector/pending";
import type { BookingCommands } from "./commands";

export type BookingCreateBody = ApiBody<"MIS_CreateAppointment">;
export type BookingCreateResult = ApiOutput<"MIS_CreateAppointment">;

export type BookingRescheduleParams = {
  name: string;
  body: ApiBody<"MIS_RescheduleAppointment">;
};

export type BookingRescheduleResult = ApiOutput<"MIS_RescheduleAppointment">;

export type BookingCancelParams = {
  name: string;
  body: ApiBody<"MIS_CancelAppointment">;
};

export type BookingCancelResult = ApiOutput<"MIS_CancelAppointment">;

export type BookingModelDeps = {
  commands: BookingCommands;
};

export type BookingPendings = {
  create: PendingEffectsMap;
  reschedule: PendingEffectsMap;
  cancel: PendingEffectsMap;
};

export type BookingErrors = {
  create: FailedEffectsMap<Error>;
  reschedule: FailedEffectsMap<Error>;
  cancel: FailedEffectsMap<Error>;
};

export type BookingModel = {
  reset: EventCallable<void>;
  createFx: Effect<BookingCreateBody, BookingCreateResult, Error>;
  rescheduleFx: Effect<BookingRescheduleParams, BookingRescheduleResult, Error>;
  cancelFx: Effect<BookingCancelParams, BookingCancelResult, Error>;
  $pendings: Store<BookingPendings>;
  $errors: Store<BookingErrors>;
  $isPending: Store<boolean>;
  $error: Store<Error | null>;
};

export function createBookingModel(
  domain: Domain,
  deps: BookingModelDeps,
): BookingModel {
  const reset = createEvent({ domain });

  const createFx = createEffect<BookingCreateBody, BookingCreateResult, Error>({
    domain,
    handler: (body) => deps.commands.create(body),
  });
  const rescheduleFx = createEffect<
    BookingRescheduleParams,
    BookingRescheduleResult,
    Error
  >({
    domain,
    handler: ({ name, body }) => deps.commands.reschedule(name, body),
  });
  const cancelFx = createEffect<BookingCancelParams, BookingCancelResult, Error>({
    domain,
    handler: ({ name, body }) => deps.commands.cancel(name, body),
  });

  const track = <TParams, TDone>(
    effectFx: Effect<TParams, TDone, Error>,
    getKey: (params: TParams) => string,
  ) => ({
    $pendings: createPendingEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
    $errors: createFailedEffectsMap({ domain, effectFx, getKey, reset: [reset] }),
  });

  const create = track(createFx, (params) => params.requestId ?? "create");
  const reschedule = track(rescheduleFx, (params) => params.name);
  const cancel = track(cancelFx, (params) => params.name);

  const $pendings = combine({
    create: create.$pendings,
    reschedule: reschedule.$pendings,
    cancel: cancel.$pendings,
  });
  const $errors = combine({
    create: create.$errors,
    reschedule: reschedule.$errors,
    cancel: cancel.$errors,
  });
  const $isPending = $pendings.map((maps) =>
    Object.values(maps).some((map) => Object.values(map).some(Boolean)),
  );
  const $error = $errors.map(
    (maps) =>
      Object.values(maps).flatMap((map) => Object.values(map)).find(Boolean) ?? null,
  );

  sample({ clock: createFx.doneData, target: appointmentChanged });
  sample({ clock: rescheduleFx.doneData, target: appointmentChanged });
  sample({ clock: cancelFx.doneData, target: appointmentChanged });

  return {
    reset,
    createFx,
    rescheduleFx,
    cancelFx,
    $pendings,
    $errors,
    $isPending,
    $error,
  };
}
