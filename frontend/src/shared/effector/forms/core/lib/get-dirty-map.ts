/**
 * Источник: @tplatform/effector/src/forms/core/lib/get-dirty-map.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: ядро форм: типы, пути, dirty-карта (V-10, FE-04).
 * cut: i18n-типы и экспорты удалены.
 * changed: @tplatform/common → локальные helpers; импорты объединены.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import type {DirtyMap} from '../types';
import {deepEqual} from './deep-equal';
import {getArrayDirtyPath} from './get-array-dirty-path';
import {getPathValue} from './get-path-value';

const MISSING_VALUE = Symbol('missing-value');

/**
 * Вычисляет dirty-пути, значения которых отличаются от актуального initial-состояния.
 *
 * @param values Текущие значения формы.
 * @param initialValues Начальные значения формы.
 * @param dirty Текущая карта dirty-путей.
 * @param changedPath Путь поля, изменённого пользователем.
 * @returns Актуальная карта dirty-путей.
 */
export function getDirtyMap<TValue extends Record<PropertyKey, unknown>>(
    values: TValue,
    initialValues: TValue,
    dirty: DirtyMap<TValue>,
    changedPath?: string
): DirtyMap<TValue> {
    const nextDirtyPaths = new Set<string>(Object.keys(dirty));

    if (changedPath) {
        // Поля внутри массива отмечаются dirty по пути ближайшего массива.
        const dirtyPath = getArrayDirtyPath(changedPath, values, initialValues) ?? changedPath;

        if (getArrayDirtyPath(dirtyPath, values, initialValues) === dirtyPath) {
            // При замене массива прежние dirty-пути его элементов больше не актуальны.
            for (const path of nextDirtyPaths) {
                if (path.startsWith(`${dirtyPath}.`)) {
                    // Удаляем состояние вложенного элемента, которое заменил новый массив.
                    nextDirtyPaths.delete(path);
                }
            }
        }

        nextDirtyPaths.add(dirtyPath);
    }

    const result: Record<string, boolean> = {};

    for (const path of nextDirtyPaths) {
        if (!deepEqual(getPathValue(values, path, MISSING_VALUE), getPathValue(initialValues, path, MISSING_VALUE))) {
            // Сохраняем только пути, чьи current и initial значения различаются.
            result[path] = true;
        }
    }

    return result;
}
