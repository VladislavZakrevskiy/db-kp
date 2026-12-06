/**
 * Источник: @tplatform/effector/src/invoke-fx/__specs__/invoke-fx.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: вызов callback внутри scope закреплён тестом (FE-03).
 * cut: ничего.
 * changed: @rstest/core → vitest, rs.fn → vi.fn; путь спеки из __specs__ → ./.
 * sync: ручной diff с upstream; кейсы не сокращать.
 */
import {allSettled, createEvent, createWatch, fork} from 'effector';
import {describe, expect, it, vi} from "vitest";

import {invokeFx} from '.';

describe('invoke-fx', () => {
    it('Должен вызывать переданную функцию', async () => {
        const scope = fork();
        const callback = vi.fn();

        await allSettled(invokeFx, {params: callback, scope});

        expect(callback).toHaveBeenCalled();
    });

    it('Должен вызывать переданную функцию с замыканием', async () => {
        const scope = fork();
        const closuredCallback = vi.fn<(argument: string) => void>();

        const argument = '123';

        const callback = () => closuredCallback(argument);

        await allSettled(invokeFx, {params: callback, scope});

        expect(closuredCallback).toHaveBeenCalledWith(argument);
    });

    it('Должен вызывать переданный ивент', async () => {
        const scope = fork();
        const event = createEvent();

        const watcher = vi.fn();

        createWatch({unit: event, fn: watcher});

        await allSettled(invokeFx, {params: event, scope});

        expect(watcher).toHaveBeenCalled();
    });

    it('Должен работать без переданной функции', async () => {
        const scope = fork();

        const watcher = vi.fn();

        createWatch({unit: invokeFx.done, fn: watcher});

        await allSettled(invokeFx, {params: undefined, scope});

        expect(watcher).toHaveBeenCalled();
    });
});
