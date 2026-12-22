// Источник: @tplatform/effector/src/create-pending-effects-map/create-pending-effects-map.ts
import {createStore, type Domain, type Effect, sample, type Unit} from "effector";

import {createUpdatesMap} from "../lib/create-updates-map";

export type PendingEffectsMap = Record<string, boolean>;

export function createPendingEffectsMap<TParams, TDone, TFail = Error>(options: {
    domain?: Domain;
    effectFx: Effect<TParams, TDone, TFail>;
    getKey: (params: TParams) => string | string[];
    reset?: Unit<unknown>[];
}) {
    const {effectFx, getKey, reset = [], domain} = options;

    const $pendings = createStore<PendingEffectsMap>({}, {domain}).reset(reset);

    sample({
        clock: effectFx,
        source: $pendings,
        fn: (pendings, params) => {
            const key = getKey(params);
            const updates = createUpdatesMap(key, true);

            return {
                ...pendings,
                ...updates,
            };
        },
        target: $pendings,
    });

    sample({
        clock: effectFx.finally,
        source: $pendings,
        fn: (pendings, {params}) => {
            const key = getKey(params);
            const updates = createUpdatesMap(key, undefined);

            const next = {...pendings};

            Object.keys(updates).forEach(key => {
                delete next[key];
            });

            return next;
        },
        target: $pendings,
    });

    return $pendings;
}
