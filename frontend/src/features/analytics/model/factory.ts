import {
  createEffect,
  createEvent,
  type Domain,
  type Effect,
  type EventCallable,
  sample,
  type Store,
} from "effector";

import type { ApiOutput } from "../../../shared/api/mis";
import { analyticsRefreshed } from "../../../shared/contracts";
import { createFailedEffectsMap, type FailedEffectsMap } from "../../../shared/effector/failed";
import { createPendingEffectsMap, type PendingEffectsMap } from "../../../shared/effector/pending";
import type { AnalyticsCommands } from "./commands";

export type AnalyticsRefreshResult = ApiOutput<"MIS_RefreshAnalytics">;

export type AnalyticsModelDeps = {
  commands: AnalyticsCommands;
};

export type AnalyticsModel = {
  reset: EventCallable<void>;
  publishFx: Effect<void, AnalyticsRefreshResult, Error>;
  $pendings: Store<PendingEffectsMap>;
  $errors: Store<FailedEffectsMap<Error>>;
  $isPending: Store<boolean>;
  $error: Store<Error | null>;
};

export function createAnalyticsModel(
  domain: Domain,
  deps: AnalyticsModelDeps,
): AnalyticsModel {
  const reset = createEvent({ domain });

  const publishFx = createEffect<void, AnalyticsRefreshResult, Error>({
    domain,
    handler: () => deps.commands.publish(),
  });

  const $pendings = createPendingEffectsMap({
    domain,
    effectFx: publishFx,
    getKey: () => "publish",
    reset: [reset],
  });
  const $errors = createFailedEffectsMap({
    domain,
    effectFx: publishFx,
    getKey: () => "publish",
    reset: [reset],
  });
  const $isPending = $pendings.map((map) => Object.values(map).some(Boolean));
  const $error = $errors.map((map) => Object.values(map).find(Boolean) ?? null);

  sample({ clock: publishFx.doneData, target: analyticsRefreshed });

  return { reset, publishFx, $pendings, $errors, $isPending, $error };
}
