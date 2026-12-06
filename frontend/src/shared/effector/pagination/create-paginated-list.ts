/**
 * Источник: @tplatform/effector/src/pagination/create-paginated-list.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: реестры с пагинацией, hard/soft reset и дедупликацией элементов (V-02, FE-03).
 * cut: README (JSDoc в коде сохранён).
 * changed: uniqBy из @tplatform/common → ../lib/uniq-by; импорты объединены;
 *          явные типы параметров sample() — TS 5.9 не выводит их через patronum and/not.
 * sync: ручной diff с upstream; контракт options и режимы reset не меняются.
 */
import {attach, createEffect, createEvent, createStore, type Effect, is, sample, type Store, type Unit} from "effector";
import {and, not} from 'patronum';

import {uniqBy} from "../lib/uniq-by";

/**
 * Объектная форма элемента reset с явным указанием режима:
 * - `'hard'` — $items сразу становится null.
 * - `'soft'` — $items остаётся видимым до прихода новых данных, затем заменяется.
 */
type ResetDescriptor = {clock: Unit<unknown>; mode: 'hard' | 'soft'};

/**
 * Элемент массива reset: Unit (сокращение для hard) или объект с явным mode.
 * @example gate.close
 * @example {clock: $filter, mode: 'soft'}
 */
type ResetEntry = Unit<unknown> | ResetDescriptor;

export type CreatePaginatedListOptions<TItem, TSource, TRequest, TResponse, TError> = {
    /**
     * Триггеры срабатывания загрузки данных.
     * @example [gate.open, $filter]
     */
    clock?: Unit<unknown>[];

    /**
     * Триггеры сброса данных.
     * Unit — жёсткий сброс: $items сразу становится null.
     * ResetDescriptor — явный mode: 'hard' или 'soft'.
     * @example [gate.close, {clock: $filter, mode: 'soft'}]
     */
    reset?: ResetEntry[];

    /**
     * Эффект загрузки данных.
     * @example
     * const fetchOrdersFx = createEffect(oprdersApi.list)
     * ...
     * effect: fetchOrdersFx
     */
    effectFx: Effect<TRequest, TResponse, TError>;

    /**
     * Данные, попадающие в getRequestParams для последующей передачи в эффект загрузки.
     * @example
     * source: combine({orderId: $orderId, orderStatus: $orderStatus})
     */
    $source: Store<TSource>;

    /**
     * Данные, по которым вычисляется пропуск загрузки.
     * @example [gate.status]
     */
    $filter: Store<boolean>;

    /**
     * Формирование объекта запроса.
     * @param params Данные из source.
     * @param prevRequest Предыдущий запрос.
     * @example
     * getRequestParams: (params, prevRequest) => ({
     *     filter: params.filter,
     *     page: prevRequest?.params.page + 20,
     *     limit: 20
     * })
     *
     * getRequestParams: (params, prevRequest) => ({
     *     filter: params.filter,
     *     pageToken: prevRequest?.response.pageToken
     * })
     */
    getRequestParams: (
        params: TSource,
        prevRequest: {
            /**
             * Параметры предыдущего запроса.
             */
            params: TRequest;

            /**
             * Ответ на предыдущий запрос.
             */
            result: TResponse;
        } | null
    ) => TRequest;

    /**
     * Вычисление окончания загрузки.
     * @param response объект ответа
     * @example
     * getIsLoaded: response => response.orders.length < 20
     *
     * getIsLoaded: response => !!response.pageToken
     */
    getIsLoaded: (response: TResponse) => boolean;

    /**
     * Получение списка данных из ответа.
     * @param response объект ответа
     * @example
     * getItems: response => response.orders
     */
    getItems: (response: TResponse) => TItem[];

    /**
     * Получение уникального идентификатора из сущности.
     * @param item сущность списка
     * @example
     * getUniqKey: order => order.id
     */
    getUniqKey: (item: TItem) => PropertyKey;
};

type InnerEffectParams<TRequest> = {
    __sessionToken: string;
    __params: TRequest;
};

export function createPaginatedList<TItem, TSource, TRequest, TResponse, TError>({
    clock = [],
    reset = [],
    effectFx,
    $source,
    $filter,
    getRequestParams,
    getIsLoaded,
    getItems,
    getUniqKey,
}: CreatePaginatedListOptions<TItem, TSource, TRequest, TResponse, TError>) {
    const reload = createEvent();

    const next = createEvent();

    const retry = createEvent();

    const update = createEvent<{key: PropertyKey; item: Partial<TItem>}>();

    const remove = createEvent<PropertyKey>();

    // Токен сессии - пересоздаётся при reset/reload, делая все pending запросы невалидными
    const $sessionToken = createStore(createSessionToken());

    // Внутренний эффект с InternalParams для доступа к sessionToken в done/fail
    const innerFx = createEffect<InnerEffectParams<TRequest>, TResponse, TError>(({__params}) => effectFx(__params));

    // Публичный эффект с автоматическим присвоением sessionToken
    const requestFx = attach({
        source: $sessionToken,
        effect: innerFx,
        mapParams: (params: TRequest, sessionToken): InnerEffectParams<TRequest> => ({
            __sessionToken: sessionToken,
            __params: params,
        }),
    });

    const resetDescriptors = reset.map(toResetDescriptor);
    const {hard: hardResets, soft: softResets} = extractUnitsFromDiscriptors(resetDescriptors);

    // Незавершённые запросы предыдущей сессии не блокируют актуальный список.
    const $pendingCount = createStore(0).reset([...hardResets, ...softResets, reload]);
    const $isPending = $pendingCount.map(count => count > 0);

    // Флаг режима замены: true после soft reset, false после первого успешного ответа.
    // Когда true — loadSuccess заменяет $items вместо того чтобы дополнять.
    const $isReplaceMode = createStore(false).reset([...hardResets, reload]);

    if (softResets.length > 0) {
        sample({
            clock: softResets,
            fn: () => true,
            target: $isReplaceMode,
        });
    }

    // Жёсткий сброс → null; мягкий сброс не трогает $items
    const $items = createStore<TItem[] | null>(null).reset([...hardResets, reload]);

    const $prevRequest = createStore<{params: TRequest; result: TResponse} | null>(null).reset([
        ...hardResets,
        ...softResets,
        reload,
        requestFx,
    ]);

    const $prevErrorParams = createStore<TRequest | null>(null).reset([
        ...hardResets,
        ...softResets,
        reload,
        requestFx,
    ]);

    const $error = createStore<TError | null>(null).reset([...hardResets, ...softResets, reload, requestFx]);

    const $isLoaded = createStore<boolean>(true).reset([...hardResets, ...softResets, reload]);

    const $hasNext = not($isLoaded);

    // Для next/retry важно не отправлять запрос пока предыдущий в процессе
    const $isNextRequestAvailable = and($filter, not($isPending));

    sample({
        clock: innerFx,
        source: $pendingCount,
        fn: count => count + 1,
        target: $pendingCount,
    });

    sample({
        clock: innerFx.finally,
        source: {sessionToken: $sessionToken, pendingCount: $pendingCount},
        filter: ({sessionToken}, {params}) => params.__sessionToken === sessionToken,
        fn: ({pendingCount}) => pendingCount - 1,
        target: $pendingCount,
    });

    // При любом сбросе или reload создаём новый токен сессии, инвалидируя все pending запросы
    sample({
        clock: [...hardResets, ...softResets, reload],
        fn: () => createSessionToken(),
        target: $sessionToken,
    });

    // Запуск загрузки при срабатывании clock или reload
    sample({
        clock: [...clock, reload],
        source: {filter: $filter, source: $source, prevRequest: $prevRequest},
        filter: ({filter}) => filter,
        fn: ({source, prevRequest}) => getRequestParams(source, prevRequest),
        target: requestFx,
    });

    // Фильтруем ошибки только от актуальной сессии (игнорируем устаревшие)
    const loadFailed = sample({
        clock: innerFx.fail,
        source: $sessionToken,
        filter: (currentToken, {params}) => params.__sessionToken === currentToken,
        fn: (_, {params, error}) => ({params: params.__params, error}),
    });

    // Сохраняем params неудачного запроса для возможности retry
    sample({
        clock: loadFailed,
        fn: ({params}) => params,
        target: $prevErrorParams,
    });

    // Сохраняем ошибку
    sample({
        clock: loadFailed,
        fn: ({error}) => error,
        target: $error,
    });

    // Фильтруем успешные ответы только от актуальной сессии (игнорируем устаревшие)
    const loadSuccess = sample({
        clock: innerFx.done,
        source: $sessionToken,
        filter: (currentToken, {params}) => params.__sessionToken === currentToken,
        fn: (_, {params, result}) => ({params: params.__params, result}),
    });

    // Добавляем загруженные элементы к существующим (с дедупликацией).
    // После soft reset первый ответ заменяет список, а не дополняет.
    sample({
        clock: loadSuccess,
        source: {currentItems: $items, isReplace: $isReplaceMode},
        fn: ({currentItems, isReplace}, response) => {
            const base = isReplace ? [] : (currentItems ?? []);
            return uniqBy([...base, ...getItems(response.result)], getUniqKey);
        },
        target: $items,
    });

    // Снимаем флаг замены после первого успешного ответа.
    // Используем sample (не .reset), чтобы выполниться ПОСЛЕ семпла обновления $items —
    // store.reset() срабатывает в фазу обновления сторов, раньше семплов.
    sample({
        clock: loadSuccess,
        filter: $isReplaceMode,
        fn: () => false,
        target: $isReplaceMode,
    });

    // Сохраняем информацию о последнем успешном запросе для пагинации
    sample({
        clock: loadSuccess,
        target: $prevRequest,
    });

    // Обновляем флаг окончания загрузки
    sample({
        clock: loadSuccess,
        fn: response => getIsLoaded(response.result),
        target: $isLoaded,
    });

    // Загрузка следующей страницы
    sample({
        clock: next,
        source: {source: $source, prevRequest: $prevRequest},
        filter: and($isNextRequestAvailable, not($isLoaded)),
        fn: ({
            source,
            prevRequest,
        }: {
            source: TSource;
            prevRequest: {params: TRequest; result: TResponse} | null;
        }) => getRequestParams(source, prevRequest),
        target: requestFx,
    });

    // Повторная попытка после ошибки
    sample({
        clock: retry,
        source: {isEnabled: $isNextRequestAvailable, params: $prevErrorParams},
        filter: ({isEnabled, params}: {isEnabled: boolean; params: TRequest | null}) =>
            isEnabled && !!params,
        fn: ({params}: {isEnabled: boolean; params: TRequest | null}) => params!,
        target: requestFx,
    });

    // Обновление элемента по ключу
    sample({
        clock: update,
        source: $items,
        filter: Boolean,
        fn: (currentItems, {key, item}) =>
            currentItems.map(currentItem =>
                getUniqKey(currentItem) === key ? {...currentItem, ...item} : currentItem
            ),
        target: $items,
    });

    // Удаление элемента по ключу
    sample({
        clock: remove,
        source: $items,
        filter: Boolean,
        fn: (currentItems, deletedItemUniqKey) => currentItems.filter(item => getUniqKey(item) !== deletedItemUniqKey),
        target: $items,
    });

    return {
        $items,
        $error,
        $hasNext,
        $isPending,
        reload,
        next,
        retry,
        remove,
        update,
    };
}

function createSessionToken(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }

    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function toResetDescriptor(entry: ResetEntry): ResetDescriptor {
    return is.unit(entry) ? {clock: entry, mode: 'hard'} : entry;
}

function extractUnitsFromDiscriptors(descriptors: ResetDescriptor[]): Record<ResetDescriptor['mode'], Unit<unknown>[]> {
    return descriptors.reduce<Record<ResetDescriptor['mode'], Unit<unknown>[]>>(
        (acc, descriptor) => {
            acc[descriptor.mode].push(descriptor.clock);

            return acc;
        },
        {hard: [], soft: []}
    );
}
