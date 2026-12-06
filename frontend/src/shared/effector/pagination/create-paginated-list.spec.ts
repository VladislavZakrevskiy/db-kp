/**
 * Источник: @tplatform/effector/src/pagination/create-paginated-list.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: пагинация, reset hard/soft и дедупликация закреплены тестами (FE-03).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs.fn → vi.fn; waitFor из @tplatform/common → node:timers/promises.
 * sync: ручной diff с upstream; кейсы не сокращать.
 */
import {allSettled, createEffect, createEvent, createStore, fork, sample, scopeBind} from 'effector';
import {setTimeout as delay} from "node:timers/promises";
import {describe, expect, it, vi} from "vitest";

import {createPromiseWithResolvers, type PromiseWithResolvers} from "../lib/promise-with-resolvers";
import {createPaginatedList} from '.';

type Response = {results: {id: string}[]};

const RESET_MODES = ['hard', 'soft', 'reload'] as const;
const OUTCOMES = ['success', 'failure'] as const;
const RESPONSE: Response = {results: [{id: 'current'}]};

const ITEMS = Array.from({length: 30}, (_, index) => ({id: index.toString(), name: `item ${index}`}));

const fetchFx = createEffect(({limit, offset}: {limit: number; offset: number}) => {
    const length = ITEMS.length;

    if (offset > length - 1) {
        return Promise.resolve({results: []});
    }

    const start = Math.min(length - 1, offset);
    const end = Math.min(length, offset + limit);

    return Promise.resolve({
        results: ITEMS.slice(start, end),
    });
});

const mounted = createEvent();

const unmounted = createEvent();

const list = createPaginatedList({
    clock: [mounted],
    reset: [unmounted],
    effectFx: fetchFx,
    $source: createStore<null>(null),
    $filter: createStore<boolean>(true),
    getRequestParams: (_, prevRequest) => {
        const prevOffset = prevRequest?.params.offset;
        const offset = typeof prevOffset === 'number' ? prevOffset + 20 : 0;

        return {
            limit: 20,
            offset,
        };
    },
    getIsLoaded: response => response.results.length < 20,
    getItems: response => response.results,
    getUniqKey: item => item.id,
});

describe('createPaginatedList', () => {
    it('should return $items as null by default', () => {
        const scope = fork();
        expect(scope.getState(list.$items)).toStrictEqual(null);
    });

    it('should return $hasNext as false by default', () => {
        const scope = fork();
        expect(scope.getState(list.$hasNext)).toBeFalsy();
    });

    it('should return $isPending as false by default', () => {
        const scope = fork();
        expect(scope.getState(list.$isPending)).toBeFalsy();
    });

    it('should cause effect when clock occurs', async () => {
        const handlerMock = vi.fn(() => ({results: [{id: 1}]}));

        const scope = fork({
            handlers: [[fetchFx, handlerMock]],
        });

        await allSettled(mounted, {scope});

        expect(handlerMock).toHaveBeenCalledTimes(1);
    });

    it('should return thrutly $isPending when effect is pending', async () => {
        const scope = fork();

        const promise = allSettled(mounted, {scope});

        expect(scope.getState(list.$isPending)).toBeTruthy();

        await promise;

        expect(scope.getState(list.$isPending)).toBeFalsy();
    });

    it('should apply getRequestParams', async () => {
        const handlerMock = vi.fn(() => ({results: []}));

        const scope = fork({
            handlers: new Map([[fetchFx, handlerMock]]),
        });

        await allSettled(mounted, {
            scope,
        });

        expect(handlerMock).toHaveBeenCalledWith({offset: 0, limit: 20});
    });

    it('should apply getIsLoaded', async () => {
        const scope1 = fork();

        await allSettled(mounted, {scope: scope1});

        expect(scope1.getState(list.$hasNext)).toBeTruthy();

        const handlerMock = () => ({results: [{id: 1}]});

        const scope2 = fork({
            handlers: new Map([[fetchFx, handlerMock]]),
        });

        await allSettled(mounted, {scope: scope1});

        expect(scope2.getState(list.$hasNext)).toBeFalsy();
    });

    it('should apply getUniqKey', async () => {
        const handlerMock = () => ({results: [{id: 1}]});

        const scope = fork({
            handlers: new Map([[fetchFx, handlerMock]]),
        });

        await allSettled(mounted, {
            scope,
        });

        expect(scope.getState(list.$items)).toStrictEqual([{id: 1}]);

        await allSettled(list.next, {
            scope,
        });

        expect(scope.getState(list.$items)).toStrictEqual([{id: 1}]);
    });

    it('should load next items by event', async () => {
        const scope = fork();

        await allSettled(mounted, {scope});

        expect(scope.getState(list.$items)).toHaveLength(20);
        expect(scope.getState(list.$hasNext)).toBeTruthy();

        await allSettled(list.next, {scope});

        expect(scope.getState(list.$items)).toHaveLength(30);
    });

    it('should reload items by event', async () => {
        const scope = fork();

        await allSettled(mounted, {scope});
        await allSettled(list.next, {scope});

        expect(scope.getState(list.$items)).toHaveLength(30);

        await allSettled(list.reload, {scope});

        expect(scope.getState(list.$items)).toHaveLength(20);
    });

    it('should delete item by event', async () => {
        const scope = fork();

        await allSettled(mounted, {scope});

        await allSettled(list.remove, {scope, params: '0'});

        expect(scope.getState(list.$items)?.[0]).toEqual({id: '1', name: 'item 1'});
    });

    it('should update item by event', async () => {
        const scope = fork();

        await allSettled(mounted, {scope});

        await allSettled(list.update, {
            scope,
            params: {
                key: '0',
                item: {name: 'test'},
            },
        });

        expect(scope.getState(list.$items)?.find(item => item.id === '0')).toEqual({id: '0', name: 'test'});
    });

    it('should send new request even when previous is pending', async () => {
        const scope = fork();

        const $filter = createStore('');
        const setFilter = createEvent<string>();

        sample({
            clock: setFilter,
            target: $filter,
        });

        const handlerMock = vi.fn(async ({filter}: {filter: string}) => {
            // Имитируем медленный запрос
            if (filter === 'first') {
                await delay(100);
            }

            return {results: [{id: '1', filter}]};
        });

        const slowFetchFx = createEffect(handlerMock);

        createPaginatedList({
            clock: [$filter],
            reset: [$filter],
            effectFx: slowFetchFx,
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: source => source,
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        // Запускаем первый запрос
        const loadPromise = allSettled(setFilter, {scope, params: 'first'});

        // Сразу меняем filter, не дожидаясь завершения первого запроса
        await allSettled(setFilter, {scope, params: 'second'});

        // Ждём завершения первого запроса
        await loadPromise;

        // Должно быть два вызова - для обоих значений фильтра
        expect(handlerMock).toHaveBeenCalledTimes(2);
        expect(handlerMock).toHaveBeenNthCalledWith(1, {filter: 'first'});
        expect(handlerMock).toHaveBeenNthCalledWith(2, {filter: 'second'});
    });

    it('should ignore stale response when source changes during pending request', async () => {
        const scope = fork();

        const $filter = createStore('');
        const setFilter = createEvent<string>();

        sample({
            clock: setFilter,
            target: $filter,
        });

        const slowFetchFx = createEffect(async ({filter}: {filter: string}) => {
            // Имитируем медленный запрос
            if (filter === 'first') {
                await delay(100);
            }

            return {results: [{id: '1', filter}]};
        });

        const list = createPaginatedList({
            clock: [$filter],
            reset: [$filter],
            effectFx: slowFetchFx,
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: source => source,
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        // Запускаем первый запрос с filter = "first"
        const loadPromise = allSettled(setFilter, {scope, params: 'first'});

        // Пока запрос выполняется, меняем filter на "second"
        await allSettled(setFilter, {scope, params: 'second'});

        // Ждём завершения первого запроса
        await loadPromise;

        // Результат должен содержать данные от последнего запроса (filter = "second"),
        // а не от первого (filter = "first")
        expect(scope.getState(list.$items)).toStrictEqual([{id: '1', filter: 'second'}]);
    });

    it('should store error in $error when effect fails', async () => {
        const scope = fork();

        const error = new Error('Test error');
        const failingFx = createEffect<{limit: number; offset: number}, {results: unknown[]}, Error>(() => {
            throw error;
        });

        const open = createEvent();

        const list = createPaginatedList({
            clock: [open],
            effectFx: failingFx,
            $source: createStore(null),
            $filter: createStore(true),
            getRequestParams: () => ({limit: 20, offset: 0}),
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: () => '1',
        });

        await allSettled(open, {scope});

        expect(scope.getState(list.$error)).toBe(error);
    });

    it('should reset $error on new request', async () => {
        const scope = fork();

        let shouldFail = true;
        const failingFx = createEffect<{limit: number; offset: number}, {results: unknown[]}, Error>(() => {
            if (shouldFail) {
                throw new Error('Test error');
            }
            return {results: []};
        });

        const open = createEvent();

        const list = createPaginatedList({
            clock: [open],
            effectFx: failingFx,
            $source: createStore(null),
            $filter: createStore(true),
            getRequestParams: () => ({limit: 20, offset: 0}),
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: () => '1',
        });

        await allSettled(open, {scope});
        expect(scope.getState(list.$error)).not.toBeNull();

        shouldFail = false;
        await allSettled(open, {scope});
        expect(scope.getState(list.$error)).toBeNull();
    });

    it('should retry last failed request', async () => {
        const scope = fork();

        let callCount = 0;
        const failingFx = createEffect<{limit: number; offset: number}, {results: {id: number}[]}, Error>(() => {
            callCount++;
            if (callCount === 1) {
                throw new Error('Test error');
            }
            return {results: [{id: callCount}]};
        });

        const open = createEvent();

        const list = createPaginatedList({
            clock: [open],
            effectFx: failingFx,
            $source: createStore(null),
            $filter: createStore(true),
            getRequestParams: () => ({limit: 20, offset: 0}),
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        // Первый запрос падает
        await allSettled(open, {scope});
        expect(scope.getState(list.$error)).not.toBeNull();
        expect(scope.getState(list.$items)).toBeNull();

        // Retry успешен
        await allSettled(list.retry, {scope});
        expect(scope.getState(list.$error)).toBeNull();
        expect(scope.getState(list.$items)).toStrictEqual([{id: 2}]);
    });

    it('should not retry when no previous error', async () => {
        const scope = fork();

        const handlerMock = vi.fn(() => ({results: [{id: '1'}]}));
        const testFx = createEffect(handlerMock);

        const open = createEvent();

        const list = createPaginatedList({
            clock: [open],
            effectFx: testFx,
            $source: createStore(null),
            $filter: createStore(true),
            getRequestParams: () => ({limit: 20, offset: 0}),
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        await allSettled(open, {scope});
        expect(handlerMock).toHaveBeenCalledTimes(1);

        // Retry не должен вызвать эффект т.к. нет ошибки
        await allSettled(list.retry, {scope});
        expect(handlerMock).toHaveBeenCalledTimes(1);
    });

    it('should not send request when filter is false', async () => {
        const scope = fork();

        const handlerMock = vi.fn(() => ({results: []}));
        const testFx = createEffect(handlerMock);

        const open = createEvent();
        const $filter = createStore(false);

        createPaginatedList({
            clock: [open],
            effectFx: testFx,
            $source: createStore(null),
            $filter: $filter,
            getRequestParams: () => ({limit: 20, offset: 0}),
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: () => '1',
        });

        await allSettled(open, {scope});

        expect(handlerMock).not.toHaveBeenCalled();
    });

    it('should not send next request when previous is pending', async () => {
        const scope = fork();

        const handlerMock = vi.fn(async () => {
            await delay(50);
            return {results: ITEMS.slice(0, 20)};
        });

        const testFx = createEffect<{limit: number; offset: number}, {results: {id: string}[]}>(
            handlerMock,
        );

        const open = createEvent();

        const list = createPaginatedList({
            clock: [open],
            effectFx: testFx,
            $source: createStore<null>(null),
            $filter: createStore(true),
            getRequestParams: (
                _: null,
                prevRequest: {params: {limit: number; offset: number}; result: Response} | null,
            ) => ({
                limit: 20,
                offset: prevRequest ? prevRequest.params.offset + 20 : 0,
            }),
            getIsLoaded: response => response.results.length < 20,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        // Запускаем загрузку
        const loadPromise = allSettled(open, {scope});

        // Пока pending, пытаемся вызвать next
        await allSettled(list.next, {scope});

        await loadPromise;

        // Должен быть только один вызов (от open), next должен быть проигнорирован
        expect(handlerMock).toHaveBeenCalledTimes(1);
    });

    it('should not send next request when all items loaded', async () => {
        const scope = fork();

        const handlerMock = vi.fn(() => ({results: [{id: '1'}]})); // Меньше 20 = всё загружено

        const testFx = createEffect(handlerMock);

        const open = createEvent();

        const list = createPaginatedList({
            clock: [open],
            effectFx: testFx,
            $source: createStore(null),
            $filter: createStore(true),
            getRequestParams: () => ({limit: 20, offset: 0}),
            getIsLoaded: response => response.results.length < 20,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        await allSettled(open, {scope});
        expect(scope.getState(list.$hasNext)).toBeFalsy();

        // next не должен вызвать эффект т.к. всё загружено
        await allSettled(list.next, {scope});
        expect(handlerMock).toHaveBeenCalledTimes(1);
    });

    it('should reset state on unmount', async () => {
        const scope = fork();

        await allSettled(mounted, {scope});
        await allSettled(list.next, {scope});

        expect(scope.getState(list.$items)).toHaveLength(30);
        expect(scope.getState(list.$hasNext)).toBeFalsy();

        await allSettled(unmounted, {scope});

        expect(scope.getState(list.$items)).toBeNull();
        expect(scope.getState(list.$hasNext)).toBeFalsy();
    });

    it('should ignore stale pagination response after reset', async () => {
        const scope = fork();

        const open = createEvent();
        const close = createEvent();

        const slowFetchFx = createEffect(async (params: {offset: number; limit: number}) => {
            // Запрос на страницу 2 (offset=20) будет медленным
            if (params.offset === 20) {
                await delay(100);
            }

            return {
                results: ITEMS.slice(params.offset, params.offset + 20),
            };
        });

        const list = createPaginatedList({
            clock: [open],
            reset: [close],
            effectFx: slowFetchFx,
            $source: createStore<null>(null),
            $filter: createStore(true),
            getRequestParams: (_, prevRequest) => {
                const prevOffset = prevRequest?.params.offset;
                const offset = typeof prevOffset === 'number' ? prevOffset + 20 : 0;

                return {limit: 20, offset};
            },
            getIsLoaded: response => response.results.length < 20,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        // 1. Открываем страницу - грузится страница 1
        await allSettled(open, {scope});
        expect(scope.getState(list.$items)).toHaveLength(20);

        // 2. Запускаем загрузку страницы 2 (медленный запрос)
        const nextPromise = allSettled(list.next, {scope});

        // Ждём чтобы запрос точно начался
        await delay(10);

        // 3. Пока страница 2 грузится, закрываем и открываем заново (reset + clock)
        await allSettled(close, {scope});
        await allSettled(open, {scope});

        // 4. Ждём завершения всех запросов (включая медленный запрос страницы 2)
        await nextPromise;
        await delay(150);

        // 5. Результат должен содержать ТОЛЬКО данные первой страницы (20 элементов),
        // а НЕ склеенные данные страниц 1 и 2 (30 элементов)
        expect(scope.getState(list.$items)).toHaveLength(20);
        expect(scope.getState(list.$items)?.[0]?.id).toBe('0');
    });

    it('should not crash when update is called with null items', async () => {
        const scope = fork();

        // $items === null
        expect(scope.getState(list.$items)).toBeNull();

        // Не должно упасть
        await allSettled(list.update, {scope, params: {key: '0', item: {name: 'test'}}});

        expect(scope.getState(list.$items)).toBeNull();
    });

    it('should not crash when remove is called with null items', async () => {
        const scope = fork();

        // $items === null
        expect(scope.getState(list.$items)).toBeNull();

        // Не должно упасть
        await allSettled(list.remove, {scope, params: '0'});

        expect(scope.getState(list.$items)).toBeNull();
    });

    it('should ignore stale response when reload fires during pending request', async () => {
        const open = createEvent();

        const slowFetchFx = createEffect(async (params: {offset: number; limit: number}) => {
            if (params.offset === 0) {
                await delay(100);
            }

            return {results: ITEMS.slice(params.offset, params.offset + 20)};
        });

        const list = createPaginatedList({
            clock: [open],
            effectFx: slowFetchFx,
            $source: createStore<null>(null),
            $filter: createStore(true),
            getRequestParams: (_, prevRequest) => {
                const prevOffset = prevRequest?.params.offset;
                const offset = typeof prevOffset === 'number' ? prevOffset + 20 : 0;

                return {limit: 20, offset};
            },
            getIsLoaded: response => response.results.length < 20,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        const scope = fork();

        // Запускаем медленный запрос
        const loadPromise = allSettled(open, {scope});

        await delay(10);

        // Reload инвалидирует текущий запрос и запускает новый (быстрый, offset=0)
        await allSettled(list.reload, {scope});

        // Ждём завершения медленного запроса
        await loadPromise;
        await delay(150);

        // Должны быть данные только от последнего reload-запроса
        expect(scope.getState(list.$items)).toHaveLength(20);
        expect(scope.getState(list.$items)?.[0]?.id).toBe('0');
    });

    it('should not retry when filter is false', async () => {
        const handlerMock = vi.fn(() => {
            throw new Error('fail');
        });
        const failFx = createEffect<{limit: number; offset: number}, never, Error>(handlerMock);

        const open = createEvent();
        const disableFilter = createEvent();
        const $filter = createStore(true);

        sample({
            clock: disableFilter,
            fn: () => false,
            target: $filter,
        });

        const list = createPaginatedList({
            clock: [open],
            effectFx: failFx,
            $source: createStore(null),
            $filter: $filter,
            getRequestParams: () => ({limit: 20, offset: 0}),
            getIsLoaded: () => true,
            getItems: () => [],
            getUniqKey: () => '1',
        });

        const scope = fork();

        await allSettled(open, {scope});
        expect(scope.getState(list.$error)).not.toBeNull();

        // Отключаем filter
        await allSettled(disableFilter, {scope});

        // Retry не должен сработать т.к. filter = false
        await allSettled(list.retry, {scope});
        expect(handlerMock).toHaveBeenCalledTimes(1);
    });

    it('should be no-op when update is called with non-existent key', async () => {
        const scope = fork();

        await allSettled(mounted, {scope});

        const itemsBefore = scope.getState(list.$items);

        await allSettled(list.update, {scope, params: {key: 'non-existent', item: {name: 'changed'}}});

        expect(scope.getState(list.$items)).toStrictEqual(itemsBefore);
    });

    it('should be no-op when remove is called with non-existent key', async () => {
        const scope = fork();

        await allSettled(mounted, {scope});

        const itemsBefore = scope.getState(list.$items);

        await allSettled(list.remove, {scope, params: 'non-existent'});

        expect(scope.getState(list.$items)).toStrictEqual(itemsBefore);
    });

    it('should set $items to empty array when response is empty on first load', async () => {
        const scope = fork();

        const open = createEvent();

        const list = createPaginatedList({
            clock: [open],
            effectFx: createEffect<{limit: number; offset: number}, {results: {id: string}[]}>(() => ({results: []})),
            $source: createStore(null),
            $filter: createStore(true),
            getRequestParams: () => ({limit: 20, offset: 0}),
            getIsLoaded: response => response.results.length < 20,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        await allSettled(open, {scope});

        expect(scope.getState(list.$items)).toStrictEqual([]);
        expect(scope.getState(list.$hasNext)).toBeFalsy();
    });

    it('should restart pagination from beginning when clock fires during pending next request', async () => {
        const scope = fork();

        const $filter = createStore('initial');
        const setFilter = createEvent<string>();

        sample({clock: setFilter, target: $filter});

        const handlerMock = vi.fn(async ({filter, offset}: {filter: string; offset: number}) => {
            // next-запрос (offset=20) будет медленным
            if (offset === 20) {
                await delay(100);
            }

            return {results: [{id: `${filter}-${offset}`, filter, offset}]};
        });

        const slowFx = createEffect(handlerMock);

        const list = createPaginatedList({
            clock: [$filter],
            reset: [$filter],
            effectFx: slowFx,
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: (source, prevRequest) => ({
                filter: source.filter,
                offset: prevRequest ? prevRequest.params.offset + 1 : 0,
                limit: 1,
            }),
            getIsLoaded: () => false,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        // Загружаем первую страницу
        await allSettled(setFilter, {scope, params: 'initial'});
        expect(scope.getState(list.$items)).toHaveLength(1);

        // Запускаем медленный next-запрос (offset=20)
        const nextPromise = allSettled(list.next, {scope});

        await delay(10);

        // Пока next pending, меняем фильтр — должен запуститься новый запрос с offset=0
        await allSettled(setFilter, {scope, params: 'changed'});

        await nextPromise;
        await delay(150);

        // Результат должен быть от нового запроса с filter=changed, offset=0
        expect(scope.getState(list.$items)).toStrictEqual([{id: 'changed-0', filter: 'changed', offset: 0}]);
    });

    it('should keep items visible during soft reset until new data arrives', async () => {
        const scope = fork();

        const setFilter = createEvent<string>();
        const $filter = createStore('');

        sample({
            clock: setFilter,
            target: $filter,
        });

        const list = createPaginatedList({
            clock: [$filter],
            reset: [{clock: $filter, mode: 'soft'}],
            effectFx: createEffect<{filter: string}, {results: {id: string; name: string}[]}>(({filter}) => ({
                results: [{id: filter, name: filter}],
            })),
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: source => source,
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        // Загружаем первый набор данных
        await allSettled(setFilter, {scope, params: 'first'});
        expect(scope.getState(list.$items)).toStrictEqual([{id: 'first', name: 'first'}]);

        // Смена фильтра: $items не сбрасывается в null, данные заменяются а не дополняются
        await allSettled(setFilter, {scope, params: 'second'});
        expect(scope.getState(list.$items)).toStrictEqual([{id: 'second', name: 'second'}]);
    });

    it('should replace items on soft reset, not append', async () => {
        const scope = fork();

        const setFilter = createEvent<string>();
        const $filter = createStore('');

        sample({
            clock: setFilter,
            target: $filter,
        });

        const list = createPaginatedList({
            clock: [$filter],
            reset: [{clock: $filter, mode: 'soft'}],
            effectFx: createEffect<{filter: string}, {results: {id: string}[]}>(({filter}) => ({
                results: [{id: `${filter}-1`}, {id: `${filter}-2`}],
            })),
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: source => source,
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        await allSettled(setFilter, {scope, params: 'a'});
        expect(scope.getState(list.$items)).toHaveLength(2);

        await allSettled(setFilter, {scope, params: 'b'});

        // Должно быть 2 элемента от нового запроса, а не 4 (склейка)
        expect(scope.getState(list.$items)).toStrictEqual([{id: 'b-1'}, {id: 'b-2'}]);
    });

    it('should keep $items as null when soft reset fires before any data loaded', async () => {
        const scope = fork();

        const setFilter = createEvent<string>();
        const $filter = createStore('');

        sample({
            clock: setFilter,
            target: $filter,
        });

        const list = createPaginatedList({
            clock: [$filter],
            reset: [{clock: $filter, mode: 'soft'}],
            effectFx: createEffect<{filter: string}, {results: {id: string}[]}>(() => ({results: [{id: '1'}]})),
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: source => source,
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        // Данные ещё не загружались — первый soft reset просто загружает, null не было
        await allSettled(setFilter, {scope, params: 'first'});
        expect(scope.getState(list.$items)).toStrictEqual([{id: '1'}]);

        // Полный reload: загружает заново (не сбрасывает в null т.к. уже есть данные)
        await allSettled(list.reload, {scope});
        expect(scope.getState(list.$items)).toStrictEqual([{id: '1'}]);
    });

    it('should allow next pagination after soft reset', async () => {
        const scope = fork();

        const setFilter = createEvent<string>();
        const $filter = createStore('');

        sample({
            clock: setFilter,
            target: $filter,
        });

        const list = createPaginatedList({
            clock: [$filter],
            reset: [{clock: $filter, mode: 'soft'}],
            effectFx: createEffect<{filter: string; offset: number}, {results: {id: string}[]}>(({filter, offset}) => ({
                results: [{id: `${filter}-${offset}`}],
            })),
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: (
                source,
                prevRequest: {params: {filter: string; offset: number}; result: {results: {id: string}[]}} | null
            ) => ({
                filter: source.filter,
                offset: prevRequest ? prevRequest.params.offset + 1 : 0,
            }),
            getIsLoaded: () => false,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        await allSettled(setFilter, {scope, params: 'a'});
        await allSettled(list.next, {scope});
        expect(scope.getState(list.$items)).toStrictEqual([{id: 'a-0'}, {id: 'a-1'}]);

        // Soft reset: данные от нового фильтра заменяют старые, пагинация стартует с 0
        await allSettled(setFilter, {scope, params: 'b'});
        expect(scope.getState(list.$items)).toStrictEqual([{id: 'b-0'}]);

        // next корректно продолжает новую пагинацию
        await allSettled(list.next, {scope});
        expect(scope.getState(list.$items)).toStrictEqual([{id: 'b-0'}, {id: 'b-1'}]);
    });

    it('should hard reset to null when non-soft entry fires', async () => {
        const scope = fork();

        const open = createEvent();
        const close = createEvent();
        const setFilter = createEvent<string>();
        const $filter = createStore('');

        sample({
            clock: setFilter,
            target: $filter,
        });

        const list = createPaginatedList({
            clock: [open, $filter],
            reset: [close, {clock: $filter, mode: 'soft'}],
            effectFx: createEffect<unknown, {results: {id: string}[]}>(() => ({results: [{id: '1'}]})),
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: () => ({}),
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        await allSettled(open, {scope});
        expect(scope.getState(list.$items)).toStrictEqual([{id: '1'}]);

        // Мягкий: данные остаются (были заменены новым запросом)
        await allSettled(setFilter, {scope, params: 'x'});
        expect(scope.getState(list.$items)).not.toBeNull();

        // Жёсткий: данные сбрасываются в null
        await allSettled(close, {scope});
        expect(scope.getState(list.$items)).toBeNull();
    });

    it('should ignore stale soft reset response after hard reset', async () => {
        const scope = fork();

        const open = createEvent();
        const close = createEvent();
        const setFilter = createEvent<string>();
        const $filter = createStore('');

        sample({
            clock: setFilter,
            target: $filter,
        });

        const slowFetchFx = createEffect<{filter: string}, {results: {id: string}[]}>(async ({filter}) => {
            if (filter === 'slow') {
                await delay(100);
            }

            return {results: [{id: filter}]};
        });

        const list = createPaginatedList({
            clock: [open, $filter],
            reset: [close, {clock: $filter, mode: 'soft'}],
            effectFx: slowFetchFx,
            $source: $filter.map(filter => ({filter})),
            $filter: createStore(true),
            getRequestParams: source => source,
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        await allSettled(open, {scope});
        expect(scope.getState(list.$items)).toStrictEqual([{id: ''}]);

        // Soft reset → медленный запрос
        const softPromise = allSettled(setFilter, {scope, params: 'slow'});

        await delay(10);

        // Жёсткий сброс пока slow-запрос ещё летит
        await allSettled(close, {scope});

        await softPromise;
        await delay(150);

        // Медленный ответ от soft reset должен быть проигнорирован (устаревший session token)
        expect(scope.getState(list.$items)).toBeNull();
    });

    it('should ignore stale error after reset', async () => {
        const open = createEvent();
        const close = createEvent();

        const slowFailingFx = createEffect(async ({slow}: {slow: boolean}) => {
            if (slow) {
                await delay(100);
                throw new Error('Slow error');
            }
            return {results: [{id: '1'}]};
        });

        const list = createPaginatedList({
            clock: [open],
            reset: [close],
            effectFx: slowFailingFx,
            $source: createStore({slow: true}),
            $filter: createStore(true),
            getRequestParams: source => source,
            getIsLoaded: () => true,
            getItems: response => response.results,
            getUniqKey: item => item.id,
        });

        const scope = fork({
            values: [[list.$error, null]],
        });

        // Запускаем медленный запрос который упадёт
        const failPromise = allSettled(open, {scope});

        await delay(10);

        // Reset до того как ошибка придёт
        await allSettled(close, {scope});

        // Ждём завершения
        await failPromise;
        await delay(150);

        // Ошибка от устаревшего запроса должна быть проигнорирована
        expect(scope.getState(list.$error)).toBeNull();
    });

    for (const mode of RESET_MODES) {
        for (const outcome of OUTCOMES) {
            it(`should ignore stale ${outcome} while the current request is pending after ${mode}`, async () => {
                const fixture = createFixture(mode);
                fixture.open();

                fixture.reset();
                // Reload уже запускает запрос новой сессии.
                if (mode !== 'reload') {
                    fixture.open();
                }
                await finish(fixture.requests[0], outcome);

                expect(fixture.scope.getState(fixture.list.$isPending)).toBe(true);
                expect(fixture.scope.getState(fixture.list.$error)).toBeNull();
                expect(fixture.scope.getState(fixture.list.$items)).toBeNull();

                await finish(fixture.requests[1], 'success');
                await allSettled(fixture.scope);
                expect(fixture.scope.getState(fixture.list.$isPending)).toBe(false);
            });

            it(`should allow ${outcome === 'success' ? 'next' : 'retry'} before the stale request finishes after ${mode}`, async () => {
                const fixture = createFixture(mode);
                fixture.open();
                fixture.reset();
                // Reload уже запускает запрос новой сессии.
                if (mode !== 'reload') {
                    fixture.open();
                }

                await finish(fixture.requests[1], outcome);

                expect(fixture.scope.getState(fixture.list.$isPending)).toBe(false);
                // После ошибки повторяем запрос, после успеха продолжаем пагинацию.
                if (outcome === 'failure') {
                    fixture.retry();
                } else {
                    fixture.next();
                }
                expect(fixture.requests).toHaveLength(3);
                expect(fixture.scope.getState(fixture.list.$isPending)).toBe(true);

                await finish(fixture.requests[0], 'success');
                expect(fixture.scope.getState(fixture.list.$isPending)).toBe(true);
                await finish(fixture.requests[2], 'success');
                await allSettled(fixture.scope);
            });
        }
    }

    for (const mode of ['hard', 'soft'] as const) {
        it(`should clear pending immediately on ${mode} reset without starting another request`, async () => {
            const fixture = createFixture(mode);
            fixture.open();
            expect(fixture.scope.getState(fixture.list.$isPending)).toBe(true);

            fixture.reset();

            expect(fixture.scope.getState(fixture.list.$isPending)).toBe(false);
            await finish(fixture.requests[0], 'success');
            await allSettled(fixture.scope);
            expect(fixture.scope.getState(fixture.list.$isPending)).toBe(false);
        });
    }

    for (const mode of ['hard', 'soft'] as const) {
        it(`should track the request started by the same ${mode} reset event`, async () => {
            const fixture = createFixture(mode, true);
            fixture.open();

            fixture.reset();
            await finish(fixture.requests[1], 'success');

            expect(fixture.scope.getState(fixture.list.$isPending)).toBe(false);
            fixture.next();
            expect(fixture.requests).toHaveLength(3);
            await finish(fixture.requests[0], 'success');
            expect(fixture.scope.getState(fixture.list.$isPending)).toBe(true);
            await finish(fixture.requests[2], 'success');
            await allSettled(fixture.scope);
        });
    }

    for (const outcome of OUTCOMES) {
        it(`should remain pending until all concurrent current requests finish after ${outcome}`, async () => {
            const fixture = createFixture('hard');
            fixture.open();
            fixture.open();

            await finish(fixture.requests[1], outcome);

            expect(fixture.scope.getState(fixture.list.$isPending)).toBe(true);
            fixture.next();
            fixture.retry();
            expect(fixture.requests).toHaveLength(2);

            await finish(fixture.requests[0], 'success');
            await allSettled(fixture.scope);
            expect(fixture.scope.getState(fixture.list.$isPending)).toBe(false);
        });
    }
});

/** Создаёт список с независимо управляемым завершением каждого запроса. */
function createFixture(mode: (typeof RESET_MODES)[number], isResetClock = false) {
    const requests: PromiseWithResolvers<Response>[] = [];
    const open = createEvent();
    const reset = createEvent();
    const effectFx = createEffect<{offset: number}, Response, Error>(() => {
        const request = createPromiseWithResolvers<Response>();
        requests.push(request);
        return request.promise;
    });
    const list = createPaginatedList({
        clock: isResetClock ? [open, reset] : [open],
        reset: [{clock: reset, mode: mode === 'soft' ? 'soft' : 'hard'}],
        effectFx,
        $source: createStore(null),
        $filter: createStore(true),
        getRequestParams: (_, previous: {params: {offset: number}; result: Response} | null) => ({
            offset: previous ? previous.params.offset + 1 : 0,
        }),
        getIsLoaded: () => false,
        getItems: response => response.results,
        getUniqKey: item => item.id,
    });
    const scope = fork();

    return {
        list,
        scope,
        requests,
        open: scopeBind(open, {scope}),
        reset: scopeBind(mode === 'reload' ? list.reload : reset, {scope}),
        next: scopeBind(list.next, {scope}),
        retry: scopeBind(list.retry, {scope}),
    };
}

/** Завершает запрос выбранным исходом и пропускает очередь Promise. */
async function finish(
    request: PromiseWithResolvers<Response> | undefined,
    outcome: (typeof OUTCOMES)[number]
) {
    // Отсутствие запроса означает ошибку запуска, а не успешное завершение сценария.
    if (!request) {
        throw new Error('Expected request to have started');
    }

    // Оба исхода должны снимать pending одинаково.
    if (outcome === 'failure') {
        request.reject(new Error('Request failed'));
    } else {
        request.resolve(RESPONSE);
    }

    await delay(0);
}
