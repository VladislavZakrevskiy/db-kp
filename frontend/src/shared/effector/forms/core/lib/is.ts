/**
 * Источник: @tplatform/common/src/{is-array,is-object,is-defined}
 * upstream: arcadia/taxi/frontend/packages/tplatform-common @ 2026-12-11
 * reason: type guards нужны формам; @tplatform/common не подключаем зависимостью (V-10, FE-04).
 * cut: JSDoc-примеры и отдельные пакеты-файлы upstream.
 * changed: три guard-а собраны в один модуль, поведение идентично.
 * sync: ручной diff с upstream; семантика Array.isArray/typeof не меняется.
 */
export function isArray<T>(value: T): value is T & unknown[];
export function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function isDefined<T>(value: T | undefined | null): value is T {
  return value !== undefined && value !== null;
}

export function isObject(value: unknown): value is Record<PropertyKey, unknown> {
  return typeof value === "object" && isDefined(value) && !isArray(value);
}
