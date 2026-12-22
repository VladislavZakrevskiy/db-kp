// Источник: @tplatform/effector/src/create-failed-effects-map/create-failed-effects-map.ts
import {createStore, type Domain, type Effect, sample, type Unit} from "effector";

import {createUpdatesMap} from "../lib/create-updates-map";

export type FailedEffectsMap<T = Error> = Record<string, T>;

export function createFailedEffectsMap<TParams, TDone, TFail = Error>(options: {
    domain?: Domain;
    effectFx: Effect<TParams, TDone, TFail>;
    getKey: (params: TParams) => string | string[];
    reset?: Unit<unknown>[];
}) {
    const {effectFx, getKey, reset = [], domain} = options;

    const $errors = createStore<FailedEffectsMap<TFail>>({}, {domain}).reset(reset);

    sample({
        clock: effectFx.fail,
        source: $errors,
        fn: (errors, {params, error}) => {
            const key = getKey(params);
            const updates = createUpdatesMap(key, error);

            return {
                ...errors,
                ...updates,
            };
        },
        target: $errors,
    });

    sample({
        clock: effectFx,
        source: $errors,
        fn: (errors, params) => {
            const key = getKey(params);
            const updates = createUpdatesMap(key, undefined);

            const next = {...errors};

            Object.keys(updates).forEach(key => {
                delete next[key];
            });

            return next;
        },
        target: $errors,
    });

    return $errors;
}
