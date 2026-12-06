/**
 * Источник: @tplatform/effector/src/forms/core/lib/error-path.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: ядро форм: типы, пути, dirty-карта (V-10, FE-04).
 * cut: i18n-типы и экспорты удалены.
 * changed: @tplatform/common → локальные helpers; импорты объединены.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
/**
 * Нормализует путь поля с ошибкой к точечной нотации.
 *
 * Например, `items[0].name` → `items.0.name`.
 *
 * @param path Исходный путь из валидатора.
 * @returns Путь в формате `foo.bar` или пустая строка для корневой ошибки.
 */
export function normalizeErrorPath(path: string | null | undefined = '') {
    if (!path) {
        return '';
    }

    // если валидатор возвращает ошибки в массивах как foo[0].bar — приводим к foo.0.bar
    return path.replace(/\[/g, '.').replaceAll(/\]/g, '');
}
