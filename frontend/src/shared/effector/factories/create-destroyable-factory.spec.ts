/**
 * Источник: @tplatform/effector/src/factories/__specs__/create-destroyable-factory.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: поведение destroyable-фабрики закреплено тестом (FE-03).
 * cut: ничего.
 * changed: @rstest/core → vitest, rs.fn → vi.fn; путь спеки из __specs__ → ./.
 * sync: ручной diff с upstream; кейсы не сокращать.
 */
import {createEvent, createStore, createWatch, sample} from 'effector';
import {describe, expect, it, vi} from "vitest";

import {createDestroyableFactory} from './create-destroyable-factory';

describe('createDestroyableFactory', () => {
    it('returns a factory that produces a model with destroy', () => {
        const factory = createDestroyableFactory(() => {
            const event = createEvent();
            const $store = createStore(0);

            sample({
                clock: event,
                source: $store,
                fn: count => count + 1,
                target: $store,
            });

            return {event};
        });

        const model = factory();

        model.event();

        expect(model).toHaveProperty('destroy');
        expect(typeof model.destroy).toBe('function');
    });

    it('destroy stops subscriptions created inside the region', () => {
        const watcher = vi.fn();

        const factory = createDestroyableFactory(() => {
            const event = createEvent();
            const $store = createStore(0);

            sample({
                clock: event,
                source: $store,
                fn: count => count + 1,
                target: $store,
            });

            createWatch({
                unit: $store,
                fn: watcher,
            });

            return {event};
        });

        const model = factory();

        model.event();

        expect(watcher).toHaveBeenCalledTimes(1);

        model.destroy();

        model.event();

        expect(watcher).toHaveBeenCalledTimes(1);
    });

    it('each invocation builds a separate instance; destroy of one does not affect the other', () => {
        const factory = createDestroyableFactory(() => {
            const event = createEvent();
            const $store = createStore(0);

            sample({
                clock: event,
                source: $store,
                fn: count => count + 1,
                target: $store,
            });

            const localWatcher = vi.fn();

            createWatch({
                unit: $store,
                fn: localWatcher,
            });

            return {event, localWatcher};
        });

        const first = factory();
        const second = factory();

        first.event();
        second.event();

        expect(first.localWatcher).toHaveBeenCalledTimes(1);
        expect(second.localWatcher).toHaveBeenCalledTimes(1);

        first.destroy();

        first.event();
        expect(first.localWatcher).toHaveBeenCalledTimes(1);

        second.event();
        expect(second.localWatcher).toHaveBeenCalledTimes(2);
    });
});
