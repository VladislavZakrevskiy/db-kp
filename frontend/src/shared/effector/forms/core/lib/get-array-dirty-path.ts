/**
 * Источник: @tplatform/effector/src/forms/core/lib/get-array-dirty-path.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: ядро форм: типы, пути, dirty-карта (V-10, FE-04).
 * cut: i18n-типы и экспорты удалены.
 * changed: @tplatform/common → локальные helpers; импорты объединены.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {getPathValue} from './get-path-value';
import {isArray} from './is';

/**
 * Возвращает путь ближайшего массива, содержащего указанное поле.
 *
 * @param path Путь изменённого поля.
 * @param values Текущие значения формы.
 * @param initialValues Начальные значения формы.
 * @returns Путь массива или undefined, если массивов в пути нет.
 */
export function getArrayDirtyPath(path: string, values: unknown, initialValues: unknown): string | undefined {
    if (isArrayPath(path, values, initialValues)) {
        // Сам путь уже указывает на массив — более широкий путь не нужен.
        return path;
    }

    const pathSegments = path.split('.');

    for (let index = pathSegments.length - 1; index > 0; index--) {
        const arrayPath = pathSegments.slice(0, index).join('.');

        if (isArrayPath(arrayPath, values, initialValues)) {
            // Идём от поля к корню, поэтому первый найденный массив — ближайший.
            return arrayPath;
        }
    }

    return undefined;
}

/**
 * Проверяет, указывает ли путь на массив в текущих или начальных значениях формы.
 *
 * @param path Проверяемый путь.
 * @param values Текущие значения формы.
 * @param initialValues Начальные значения формы.
 * @returns Признак того, что путь ведёт к массиву.
 */
function isArrayPath(path: string, values: unknown, initialValues: unknown): boolean {
    return isArray(getPathValue(values, path)) || isArray(getPathValue(initialValues, path));
}
