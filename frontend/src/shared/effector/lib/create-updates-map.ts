/**
 * Источник: @tplatform/effector/src/lib/create-updates-map.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: общий помощник карт pending/failed по ключу запроса (V-03, FE-03).
 * cut: ничего.
 * changed: форматирование под code style проекта, поведение идентично.
 * sync: ручной diff с upstream; сигнатура keys/value не меняется.
 */
export function createUpdatesMap<TValue>(
  keys: string | string[],
  value: TValue,
): Record<string, TValue> {
  if (typeof keys === "string") {
    return { [keys]: value };
  }

  return keys.reduce<Record<string, TValue>>((acc, key) => {
    acc[key] = value;

    return acc;
  }, {});
}
