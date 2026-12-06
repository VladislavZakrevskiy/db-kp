/**
 * Источник: @tplatform/effector/src/forms/core/lib/get-path-value.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: ядро форм: типы, пути, dirty-карта (V-10, FE-04).
 * cut: i18n-типы и экспорты удалены.
 * changed: @tplatform/common → локальные helpers; импорты объединены.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {isArray, isObject} from './is';

/**
 * Получает значение по пути, возвращая missingValue для отсутствующих сегментов.
 *
 * @param value Исходный объект или массив.
 * @param path Путь к искомому значению.
 * @param missingValue Значение для отсутствующего или недостижимого сегмента.
 * @returns Найденное значение или missingValue.
 */
export function getPathValue(value: unknown, path: string, missingValue: unknown = undefined): unknown {
    let result = value;

    for (const segment of path.split('.')) {
        if (!isObject(result) && !isArray(result)) {
            // Дальнейший путь нельзя пройти через примитив или отсутствующее значение.
            return missingValue;
        }

        const descriptor = Object.getOwnPropertyDescriptor(result, segment);

        if (!descriptor) {
            // Не читаем свойства из прототипа: путь должен состоять из собственных полей.
            return missingValue;
        }

        if ('value' in descriptor) {
            // Берём значение data-свойства без обращения к цепочке прототипов.
            result = descriptor.value;
        } else {
            // Вызываем getter с исходным владельцем свойства как this.
            result = descriptor.get?.call(result);
        }
    }

    return result;
}
