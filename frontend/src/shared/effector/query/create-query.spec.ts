/**
 * Источник: @tplatform/effector — контракт `createAbortableEffect` (V-04), который проверяется тестами;
 * спека оригинальная (FE-05): upstream-кейсов для createQuery нет.
 */
import {allSettled, createEffect, createEvent, type Effect, fork} from 'effector';
import {expect, test, vi} from 'vitest';

import {ApiError} from '../../api/errors';
import {createPromiseWithResolvers} from '../lib/promise-with-resolvers';
import {createQuery, type LoadParams} from './create-query';

function setup(loadFx: Effect<LoadParams<string>, string>) {
  const invalidate = createEvent();
  const reset = createEvent();
  const model = createQuery({
    loadFx,
    getKey: (params: string) => params,
    invalidate,
    reset,
  });

  return {model, invalidate, reset};
}

test('два refresh одного ключа вызывают loadFx один раз', async () => {
  const deferred = createPromiseWithResolvers<string>();
  const calls = vi.fn();
  const loadFx = createEffect((request: LoadParams<string>) => {
    calls(request.params);
    return deferred.promise;
  });
  const {model} = setup(loadFx);
  const scope = fork();

  const first = allSettled(model.refresh, {scope, params: 'k'});
  await vi.waitFor(() => {
    expect(calls).toHaveBeenCalledTimes(1);
  });
  const second = allSettled(model.refresh, {scope, params: 'k'});

  expect(calls).toHaveBeenCalledWith('k');

  deferred.resolve('value');
  await Promise.all([first, second]);

  expect(scope.getState(model.$cache)).toEqual({k: 'value'});
  expect(scope.getState(model.$pending)).toEqual({});
});

test('reset отменяет полёт и чистит pending/errors', async () => {
  let signal: AbortSignal | undefined;
  const loadFx = createEffect((request: LoadParams<string>) => {
    signal = request.signal;
    return new Promise<string>((_resolve, reject) => {
      request.signal.addEventListener('abort', () => {
        reject(new DOMException('aborted', 'AbortError'));
      });
    });
  });
  const {model, reset} = setup(loadFx);
  const scope = fork();

  const inFlight = allSettled(model.refresh, {scope, params: 'k'});
  await vi.waitFor(() => {
    expect(signal).toBeDefined();
  });

  await allSettled(reset, {scope});
  await inFlight;

  expect(signal?.aborted).toBe(true);
  expect(scope.getState(model.$pending)).toEqual({});
  expect(scope.getState(model.$errors)).toEqual({});
});

test('отмена с ApiError(kind="aborted") не попадает в $errors', async () => {
  const abortError = new ApiError('aborted', 13, 'Запрос отменён.');
  const loadFx = createEffect<LoadParams<string>, string, Error>(() => Promise.reject(abortError));
  const {model} = setup(loadFx);
  const scope = fork();

  await allSettled(model.refresh, {scope, params: 'k'});

  expect(scope.getState(model.$cache)).toEqual({});
  expect(scope.getState(model.$errors)).toEqual({});
  expect(scope.getState(model.$pending)).toEqual({});
});

test('invalidate перезагружает последний запрос', async () => {
  let call = 0;
  const loadFx = createEffect((request: LoadParams<string>) => {
    call += 1;
    return Promise.resolve(`${request.params}-${call === 1 ? 'first' : 'second'}`);
  });
  const {model, invalidate} = setup(loadFx);
  const scope = fork();

  await allSettled(model.refresh, {scope, params: 'k'});
  expect(scope.getState(model.$cache)).toEqual({k: 'k-first'});

  await allSettled(invalidate, {scope});

  expect(call).toBe(2);
  expect(scope.getState(model.$cache)).toEqual({k: 'k-second'});
});

test('ошибка не стирает кэш и попадает в $errors', async () => {
  let call = 0;
  const loadFx = createEffect((request: LoadParams<string>) => {
    call += 1;
    if (call === 1) {
      return Promise.resolve(`${request.params}-kept`);
    }
    return Promise.reject(new Error('boom'));
  });
  const {model} = setup(loadFx);
  const scope = fork();

  await allSettled(model.refresh, {scope, params: 'k'});
  await allSettled(model.refresh, {scope, params: 'k'});

  expect(scope.getState(model.$cache)).toEqual({k: 'k-kept'});
  expect(scope.getState(model.$errors).k).toBeInstanceOf(Error);
  expect(scope.getState(model.$pending)).toEqual({});
});
