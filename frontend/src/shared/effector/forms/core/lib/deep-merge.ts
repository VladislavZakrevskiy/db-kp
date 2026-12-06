/**
 * Источник: @tplatform/effector/src/forms/core/create-form.ts (patch через deepmerge)
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: `patch` глубоко сливает частичное обновление формы, массивы заменяются целиком (V-10, FE-04).
 * cut: npm-зависимость deepmerge@4: клонирование, symbol-ключи, кастомные arrayMerge/isMergeableObject.
 * changed: локальная реализация с фиксированной политикой массивов (source заменяет target).
 * sync: поведение проверяется create-form.spec (patch вложенных объектов и массивов).
 */
const PLAIN_OBJECT = "[object Object]";

function isMergeable(value: unknown): value is Record<string, unknown> {
  return Object.prototype.toString.call(value) === PLAIN_OBJECT;
}

/**
 * Глубоко сливает частичное обновление в значения формы.
 *
 * Массив из `source` заменяет массив в `target` целиком: устаревшие элементы не сохраняются.
 *
 * @param target Текущие значения формы.
 * @param source Частичное обновление (`patch`).
 * @returns Новое значение без мутации `target` и `source`.
 */
export function deepMerge<T>(target: T, source: unknown): T {
  if (!isMergeable(target) || !isMergeable(source)) {
    return (Array.isArray(source) ? [...source] : source) as T;
  }

  const result: Record<string, unknown> = {...target};

  for (const [key, value] of Object.entries(source)) {
    const current = result[key];

    if (Array.isArray(value)) {
      result[key] = [...value];
    } else if (isMergeable(current) && isMergeable(value)) {
      result[key] = deepMerge(current, value);
    } else if (value !== undefined) {
      result[key] = value;
    }
  }

  return result as T;
}
