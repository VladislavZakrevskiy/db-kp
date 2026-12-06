/**
 * Источник: @tplatform/effector/src/create-failed-effects-map/__specs__/create-failed-effects-map.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: карта ошибок по ключу закреплена тестом (FE-03).
 * cut: ничего.
 * changed: @rstest/core → vitest.
 * sync: ручной diff с upstream; кейсы не сокращать.
 */
import {allSettled, createDomain, createEffect, createEvent, fork} from 'effector';
import {describe, expect, it} from "vitest";

import {createFailedEffectsMap} from '.';

const ERROR = new Error();

const fakeFx = createEffect(async (): Promise<string> => {
    return Promise.reject(ERROR);
});

describe('createFailedEffectsMap', () => {
    it('should return empty object by default', () => {
        const scope = fork({});

        const $store = createFailedEffectsMap({
            effectFx: fakeFx,
            getKey: () => 'foo',
        });

        expect(scope.getState($store)).toStrictEqual({});
    });

    it('should set error by key when effect failed', async () => {
        const scope = fork({});

        const $store = createFailedEffectsMap({
            effectFx: fakeFx,
            getKey: () => 'foo',
        });

        await allSettled(fakeFx, {scope});

        expect(scope.getState($store)).toStrictEqual({foo: ERROR});
    });

    it('should set error by array key when effect failed', async () => {
        const scope = fork({});

        const $store = createFailedEffectsMap({
            effectFx: fakeFx,
            getKey: () => ['foo', 'bar'],
        });

        await allSettled(fakeFx, {scope});

        expect(scope.getState($store)).toStrictEqual({foo: ERROR, bar: ERROR});
    });

    it('should reset state when effect is called', async () => {
        function createFakeFx() {
            let i = 0;

            return () => {
                if (i === 0) {
                    i++;
                    return Promise.reject(ERROR);
                } else {
                    return Promise.resolve();
                }
            };
        }

        const scope = fork({
            handlers: [[fakeFx, createFakeFx()]],
        });

        const $store = createFailedEffectsMap({
            effectFx: fakeFx,
            getKey: () => 'foo',
        });

        await allSettled(fakeFx, {scope});

        expect(scope.getState($store)).toStrictEqual({foo: ERROR});

        await allSettled(fakeFx, {scope});

        expect(scope.getState($store)).toStrictEqual({});
    });

    it('should reset state by external trigger', async () => {
        const fakeEvent = createEvent();

        const $store = createFailedEffectsMap({
            effectFx: fakeFx,
            getKey: () => 'foo',
            reset: [fakeEvent],
        });

        const scope = fork({values: [[$store, {foo: true}]]});

        await allSettled(fakeEvent, {scope});

        expect(scope.getState($store)).toStrictEqual({});
    });

    it('should work with domain', () => {
        const domain = createDomain();

        expect(domain.history.stores.size).toBe(0);

        const $store = createFailedEffectsMap({
            domain,
            effectFx: fakeFx,
            getKey: () => 'foo',
        });

        expect(domain.history.stores.size).toBe(1);
        expect(domain.history.stores.has($store)).toBe(true);
    });
});
