/**
 * Источник: @tplatform/effector/src/create-pending-effects-map/__specs__/create-pending-effects-map.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: карта busy по ключу закреплена тестом (FE-03).
 * cut: ничего.
 * changed: @rstest/core → vitest, rs.fn → vi.fn; путь спеки из __specs__ → ./.
 * sync: ручной diff с upstream; кейсы не сокращать.
 */
import {allSettled, createDomain, createEffect, createEvent, createWatch, fork} from 'effector';
import {describe, expect, it, vi} from "vitest";

import {createPendingEffectsMap} from '.';

const fakeFx = createEffect(async (id: string | string[]): Promise<string | string[]> => {
    return Promise.resolve(id);
});

describe('createPendingEffectsMap', () => {
    it('should return empty object by default', () => {
        const scope = fork({});

        const $store = createPendingEffectsMap({
            effectFx: fakeFx,
            getKey: id => id,
        });

        expect(scope.getState($store)).toStrictEqual({});
    });

    it('should toggle pending state by key when effect running', async () => {
        const scope = fork({});
        const watcher = vi.fn();

        const $store = createPendingEffectsMap({
            effectFx: fakeFx,
            getKey: id => id,
        });

        createWatch({unit: $store, fn: watcher});

        await allSettled(fakeFx, {params: 'foo', scope});

        expect(watcher).toHaveBeenNthCalledWith(1, {foo: true});
        expect(watcher).toHaveBeenNthCalledWith(2, {});
    });

    it('should toggle pending state by array key when effect running', async () => {
        const scope = fork({});
        const watcher = vi.fn();

        const $store = createPendingEffectsMap({
            effectFx: fakeFx,
            getKey: id => id,
        });

        createWatch({unit: $store, fn: watcher});

        await allSettled(fakeFx, {params: ['foo', 'bar'], scope});

        expect(watcher).toHaveBeenNthCalledWith(1, {foo: true, bar: true});
        expect(watcher).toHaveBeenNthCalledWith(2, {});
    });

    it('should reset state by external trigger', async () => {
        const fakeEvent = createEvent();

        const $store = createPendingEffectsMap({
            effectFx: fakeFx,
            getKey: id => id,
            reset: [fakeEvent],
        });

        const scope = fork({values: [[$store, {foo: true}]]});

        await allSettled(fakeEvent, {scope});

        expect(scope.getState($store)).toStrictEqual({});
    });

    it('should work with domain', () => {
        const domain = createDomain();

        expect(domain.history.stores.size).toBe(0);

        const $store = createPendingEffectsMap({
            domain,
            effectFx: fakeFx,
            getKey: id => id,
        });

        expect(domain.history.stores.size).toBe(1);
        expect(domain.history.stores.has($store)).toBe(true);
    });
});
