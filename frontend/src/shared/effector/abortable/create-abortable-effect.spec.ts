/**
 * Источник: @tplatform/effector/src/create-abortable-effect/create-abortable-effect.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: отмена и отсев устаревших ответов закреплены тестами (FE-03).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs.fn → vi.fn; createPromiseWithResolvers из @tplatform/common
 *          вендорен в ../lib/promise-with-resolvers; expect-type → expectTypeOf из vitest.
 * sync: ручной diff с upstream; кейсы не сокращать.
 */
import {allSettled, createEffect, createEvent, createStore, createWatch, type Event,fork, sample} from "effector";
import {describe, expect, expectTypeOf, it, vi} from "vitest";

import {createPromiseWithResolvers} from "../lib/promise-with-resolvers";
import {createAbortableEffect} from '.';

describe('createAbortableEffect', () => {
    it('forwards errors and works without lifecycle dependencies', async () => {
        const error = new Error('Unavailable');
        const effectFx = createEffect<{params: string; signal: AbortSignal}, string, typeof error>(() =>
            Promise.reject(error)
        );
        const requestFx = createAbortableEffect({effectFx, reset: []});
        const scope = fork();
        const onFailure = vi.fn();
        const stop = createWatch({unit: requestFx.latestFailData, scope, fn: onFailure});

        const result = await allSettled(requestFx, {scope, params: 'items'});

        expectTypeOf(requestFx.failData).toEqualTypeOf<Event<typeof error>>();
        expectTypeOf(requestFx.latestFailData).toEqualTypeOf<Event<typeof error>>();
        expect(result).toEqual({status: 'fail', value: error});
        expect(onFailure).toHaveBeenCalledWith(error);
        expect(scope.getState(requestFx.latestPending)).toBe(false);
        stop();
    });

    it('preserves ordinary completion events for stale and current requests', async () => {
        const first = createPromiseWithResolvers<string>();
        const second = createPromiseWithResolvers<string>();
        const handler = vi.fn<Handler>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {requestFx, scope, $results} = setup(handler);
        const onDone = vi.fn();
        const onFail = vi.fn();
        const doneWatch = createWatch({unit: requestFx.doneData, scope, fn: onDone});
        const failWatch = createWatch({unit: requestFx.failData, scope, fn: onFail});
        const error = new Error('Stale failure');

        void allSettled(requestFx, {scope, params: 'old'});
        void allSettled(requestFx, {scope, params: 'new'});
        second.resolve('current');
        first.reject(error);
        await allSettled(scope);

        expect(onDone).toHaveBeenCalledWith('current');
        expect(onFail).toHaveBeenCalledWith(error);
        expect(scope.getState($results)).toEqual(['current']);
        doneWatch();
        failWatch();
    });

    it('aborts only the request belonging to the reset scope', async () => {
        const first = createPromiseWithResolvers<string>();
        const second = createPromiseWithResolvers<string>();
        const started = createPromiseWithResolvers<undefined>();
        const handler = vi
            .fn<Handler>()
            .mockImplementationOnce(() => first.promise)
            .mockImplementationOnce(() => {
                started.resolve(undefined);
                return second.promise;
            });
        const {requestFx, reset, scope, $results} = setup(handler);
        const otherScope = fork();
        const firstLoad = allSettled(requestFx, {scope, params: 'same'});
        const secondLoad = allSettled(requestFx, {scope: otherScope, params: 'same'});
        await started.promise;

        void allSettled(reset, {scope});
        const firstWasAborted = handler.mock.calls[0]?.[0].signal.aborted;
        const secondWasAborted = handler.mock.calls[1]?.[0].signal.aborted;
        first.resolve('old');
        second.resolve('current');
        await Promise.all([firstLoad, secondLoad]);

        expect(firstWasAborted).toBe(true);
        expect(secondWasAborted).toBe(false);
        expect(scope.getState($results)).toEqual([]);
        expect(otherScope.getState($results)).toEqual(['current']);
    });

    it('accepts the latest result for repeated identical payloads', async () => {
        const first = createPromiseWithResolvers<string>();
        const second = createPromiseWithResolvers<string>();
        const effect = vi.fn<Handler>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {requestFx, scope, $results} = setup(effect);

        void allSettled(requestFx, {scope, params: 'same'});
        void allSettled(requestFx, {scope, params: 'same'});
        second.resolve('new');
        first.resolve('old');
        await allSettled(scope);

        expect(effect.mock.calls[0]?.[0].signal.aborted).toBe(true);
        expect(effect.mock.calls[1]?.[0].signal.aborted).toBe(false);
        expect(scope.getState($results)).toEqual(['new']);
        expect(scope.getState(requestFx.latestPending)).toBe(false);
    });

    it('stops loading when the latest request completes while an older one is still running', async () => {
        const first = createPromiseWithResolvers<string>();
        const second = createPromiseWithResolvers<string>();
        const accepted = createPromiseWithResolvers<undefined>();
        const effect = vi.fn<Handler>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {requestFx, scope} = setup(effect);
        const acceptedFx = createEffect(() => {
            accepted.resolve(undefined);
        });
        sample({clock: requestFx.latestDoneData, target: acceptedFx});
        void allSettled(requestFx, {scope, params: 'first'});
        void allSettled(requestFx, {scope, params: 'second'});

        second.resolve('new');
        await accepted.promise;
        const isPendingAfterLatest = scope.getState(requestFx.latestPending);
        first.resolve('old');
        await allSettled(scope);

        expect(isPendingAfterLatest).toBe(false);
    });

    it('keeps loading when a stale request completes before the latest one', async () => {
        const first = createPromiseWithResolvers<string>();
        const second = createPromiseWithResolvers<string>();
        const completed = createPromiseWithResolvers<undefined>();
        const effect = vi.fn<Handler>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {requestFx, scope, $results, effectFx} = setup(effect);
        const completedFx = createEffect(() => {
            completed.resolve(undefined);
        });
        sample({clock: effectFx.doneData, target: completedFx});
        void allSettled(requestFx, {scope, params: 'first'});
        void allSettled(requestFx, {scope, params: 'second'});

        first.resolve('old');
        await completed.promise;
        const isPendingAfterStale = scope.getState(requestFx.latestPending);
        second.resolve('new');
        await allSettled(scope);

        expect(isPendingAfterStale).toBe(true);
        expect(scope.getState($results)).toEqual(['new']);
    });

    it('suppresses stale failures and reports a current failure', async () => {
        const first = createPromiseWithResolvers<string>();
        const second = createPromiseWithResolvers<string>();
        const effect = vi.fn<Handler>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {requestFx, scope, $errors} = setup(effect);
        const error = new Error('Current failure');
        void allSettled(requestFx, {scope, params: 'first'});
        void allSettled(requestFx, {scope, params: 'second'});

        first.reject(new Error('Stale failure'));
        second.reject(error);
        await allSettled(scope);

        expect(scope.getState($errors)).toEqual([error]);
        expect(scope.getState(requestFx.latestPending)).toBe(false);
    });

    it('invalidates pending success on reset', async () => {
        const response = createPromiseWithResolvers<string>();
        const effect = vi.fn<Handler>(() => response.promise);
        const {requestFx, reset, scope, $results} = setup(effect);
        void allSettled(requestFx, {scope, params: 'same'});

        void allSettled(reset, {scope});
        const isPendingAfterReset = scope.getState(requestFx.latestPending);
        const isNativePendingAfterReset = scope.getState(requestFx.pending);
        response.resolve('old');
        await allSettled(scope);

        expect(effect.mock.calls[0]?.[0].signal.aborted).toBe(true);
        expect(isPendingAfterReset).toBe(false);
        expect(isNativePendingAfterReset).toBe(true);
        expect(scope.getState($results)).toEqual([]);
    });

    it('invalidates pending failure on reset', async () => {
        const response = createPromiseWithResolvers<string>();
        const {requestFx, reset, scope, $errors} = setup(vi.fn<Handler>(() => response.promise));
        void allSettled(requestFx, {scope, params: 'same'});

        void allSettled(reset, {scope});
        response.reject(new Error('Old failure'));
        await allSettled(scope);

        expect(scope.getState($errors)).toEqual([]);
    });

    it('invalidates a previous lifetime when reopened with the same payload', async () => {
        const first = createPromiseWithResolvers<string>();
        const second = createPromiseWithResolvers<string>();
        const effect = vi.fn<Handler>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {requestFx, reset, scope, $results} = setup(effect);
        void allSettled(requestFx, {scope, params: 'same'});
        void allSettled(reset, {scope});
        void allSettled(requestFx, {scope, params: 'same'});

        second.resolve('new');
        first.resolve('old');
        await allSettled(scope);

        expect(scope.getState($results)).toEqual(['new']);
    });

    it('isolates requests between scopes and factory instances', async () => {
        const first = createPromiseWithResolvers<string>();
        const second = createPromiseWithResolvers<string>();
        const effect = vi.fn<Handler>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const {requestFx, scope, $results} = setup(effect);
        const otherScope = fork();
        const other = setup(vi.fn<Handler>(() => Promise.resolve('independent')));
        void allSettled(requestFx, {scope, params: 'same'});
        void allSettled(requestFx, {scope: otherScope, params: 'same'});

        await allSettled(other.requestFx, {scope: other.scope, params: 'same'});
        second.resolve('second scope');
        first.resolve('first scope');
        await Promise.all([allSettled(scope), allSettled(otherScope)]);

        expect(effect.mock.calls[0]?.[0].signal.aborted).toBe(false);
        expect(effect.mock.calls[1]?.[0].signal.aborted).toBe(false);
        expect(scope.getState($results)).toEqual(['first scope']);
        expect(otherScope.getState($results)).toEqual(['second scope']);
        expect(other.scope.getState(other.$results)).toEqual(['independent']);
    });
});

type Handler = (requestFx: {params: string; signal: AbortSignal}) => Promise<string>;

/** Создаёт запрос с управляемой внешней операцией и наблюдаемыми публичными результатами. */
function setup(handler: Handler) {
    const effectFx = createEffect<{params: string; signal: AbortSignal}, string>(handler);
    const reset = createEvent();
    const requestFx = createAbortableEffect({effectFx, reset: [reset]});
    const $results = createStore<string[]>([]);
    const $errors = createStore<Error[]>([]);
    sample({
        clock: requestFx.latestDoneData,
        source: $results,
        fn: (results, result) => [...results, result],
        target: $results,
    });
    sample({
        clock: requestFx.latestFailData,
        source: $errors,
        fn: (errors, error) => [...errors, error],
        target: $errors,
    });

    return {requestFx, reset, $results, $errors, effectFx, scope: fork()};
}
