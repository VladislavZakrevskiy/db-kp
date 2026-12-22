// Источник: @tplatform/effector/src/lib/create-updates-map.ts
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
