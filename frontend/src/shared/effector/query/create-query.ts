/**
 * Источник: @tplatform/effector — контракт `createAbortableEffect` и карт pending/failed (V-03/V-04);
 * вендоренной копии `createQuery` в upstream нет, реализация оригинальная (FE-05).
 * reason: единый кэш/дедупликация/инвалидация/отмена поверх вендоренных примитивов.
 * cut: ничего не копировалось.
 * changed: ошибки фильтруют abort, поэтому вместо `createFailedEffectsMap` — keyed-стор ниже.
 * Контракт: один активный полёт на экземпляр query (`createAbortableEffect` отменяет предыдущий).
 * Параллельные ключи в одном экземпляре не поддерживаются: разные ключи/экраны — отдельный createQuery.
 * sync: контракт `{loadFx, getKey, invalidate, reset}` фиксируется FE-05 и моделями FE-07/08.
 */
import {
  createEvent,
  createStore,
  type Effect,
  type EventCallable,
  sample,
  type Store,
  type Unit,
} from 'effector';

import {createAbortableEffect} from '../abortable';
import {createPendingEffectsMap, type PendingEffectsMap} from '../pending';

export type LoadParams<Params> = {
  params: Params;
  signal: AbortSignal;
};

export type CreateQueryOptions<Params, Result> = {
  /**
   * Эффект загрузки; получает сигнал отмены от `createAbortableEffect`.
   * Контракт: обязан уважать `signal` — иначе отменённый ответ может попасть в кэш.
   */
  loadFx: Effect<LoadParams<Params>, Result, Error>;
  /** Ключ кэша; одинаковый ключ + pending → дедупликация. */
  getKey: (params: Params) => string;
  /** Событие инвалидации: повторяет последний запрос. */
  invalidate: Unit<unknown>;
  /** Сброс: отменяет полёт, чистит pending/errors/last; кэш сохраняется. */
  reset: Unit<unknown>;
};

export type QueryModel<Params, Result> = {
  /** Успешные ответы по ключу; ошибка и abort не стирают значение. */
  $cache: Store<Record<string, Awaited<Result>>>;
  /** Параметры последнего запущенного запроса — база для invalidate. */
  $last: Store<Params | null>;
  /** Карта «ключ → идёт загрузка» (вендоренный pending-мэп). */
  $pending: Store<PendingEffectsMap>;
  /** Ошибки по ключу; abort в карту не попадает. */
  $errors: Store<Record<string, Error>>;
  refresh: EventCallable<Params>;
  reset: Unit<unknown>;
};

/**
 * Отмена — не ошибка пользователя: DOMException AbortError или ApiError(kind="aborted")
 * из транспорта FE-02 (структурная проверка без импорта shared/api).
 */
function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return typeof error === 'object' && error !== null && 'kind' in error && error.kind === 'aborted';
}

export function createQuery<Params, Result>(
  options: CreateQueryOptions<Params, Result>,
): QueryModel<Params, Result> {
  const {loadFx, getKey, invalidate, reset} = options;

  const refresh = createEvent<Params>();

  const $last = createStore<Params | null>(null).reset(reset);
  sample({clock: refresh, target: $last});

  // Отмена предыдущего полёта и отсев устаревших ответов — вендоренный примитив.
  // Вендоренный примитив возвращает расширенный Effect; latest-события здесь не нужны,
  // поэтому приводим к базовому контракту эффекта.
  const queryFx = createAbortableEffect<Params, Result>({
    effectFx: loadFx,
    reset: [reset],
  }) as Effect<Params, Awaited<Result>, Error>;

  const $pending = createPendingEffectsMap<Params, Awaited<Result>>({
    effectFx: queryFx,
    getKey,
    reset: [reset],
  });

  // Ошибки по ключу: abort — не ошибка пользователя, его в карту не пишем.
  const $errors = createStore<Record<string, Error>>({}).reset(reset);
  sample({
    clock: refresh,
    source: $errors,
    fn: (errors, params) => {
      const next = {...errors};
      delete next[getKey(params)];
      return next;
    },
    target: $errors,
  });
  sample({
    clock: queryFx.fail,
    source: $errors,
    filter: (_, {error}) => !isAbortError(error),
    fn: (errors, {params, error}) => ({...errors, [getKey(params)]: error}),
    target: $errors,
  });

  // Один ключ — один полёт: повторный refresh по pending-ключу не запускает эффект.
  sample({
    clock: refresh,
    source: $pending,
    filter: (pending, params) => !pending[getKey(params)],
    // source нужен только для дедупликации: эффект получает params из clock, не карту.
    fn: (_, params) => params,
    target: queryFx,
  });

  // Инвалидация переигрывает последний запрос; без него — no-op.
  sample({
    clock: invalidate,
    source: $last,
    filter: (last) => last !== null,
    // filter гарантирует не-null; каст снимает ограничение generic Params в sample.
    fn: (last) => last as Params,
    target: refresh,
  });

  // Кэш пишется только актуальным успешным ответом; ошибка значение не трогает.
  const $cache = createStore<Record<string, Awaited<Result>>>({});
  sample({
    clock: queryFx.done,
    source: $cache,
    fn: (cache, {params, result}) => ({...cache, [getKey(params)]: result}),
    target: $cache,
  });

  return {$cache, $last, $pending, $errors, refresh, reset};
}
