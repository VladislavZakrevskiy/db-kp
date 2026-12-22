// Источник: @tplatform/common/src/uniq-by/uniq-by.ts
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
