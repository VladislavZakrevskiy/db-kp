/**
 * Источник: @tplatform/common/src/uniq-by/uniq-by.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-common @ 2026-12-11
 * reason: дедупликация элементов пагинированного списка по ключу (V-02, FE-03).
 * cut: README и спека upstream.
 * changed: только форматирование и явные типы; поведение — первый элемент на ключ.
 * sync: ручной diff с upstream; порядок элементов и выбор первого значения не менять.
 */
export function uniqBy<T>(items: T[], getKey: (value: T) => PropertyKey): T[] {
  const unique = new Map<PropertyKey, T>();

  for (const item of items) {
    const key = getKey(item);

    if (!unique.has(key)) {
      unique.set(key, item);
    }
  }

  return [...unique.values()];
}
