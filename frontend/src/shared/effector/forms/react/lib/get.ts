/**
 * Источник: @tplatform/effector/src/forms/react/lib/get.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки формы/поля (V-10, FE-04).
 * cut: ничего.
 * changed: @tplatform/common → локальные guards.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import type {Paths, PathValue} from '../../core';
import {isArray, isDefined} from '../../core/lib/is';

/**
 * Получает значение из объекта по строковому пути
 * @param obj - Исходный объект
 * @param path - Строковый путь к свойству
 * @param defaultValue - Значение по умолчанию, если путь не найден
 * @returns Значение по указанному пути или defaultValue
 */
export function get<
    TObject extends Record<PropertyKey, unknown>,
    TPath extends Paths<TObject>,
    TDefault extends PathValue<TObject, TPath>,
>(obj: TObject, path: TPath, defaultValue?: TDefault): PathValue<TObject, TPath> | TDefault {
    const keys = path.split('.');
    let result: unknown = obj;

    for (const key of keys) {
        if (!isObjectLike(result) || (isArray(result) && !isIntegerLike(key))) {
            return defaultValue as TDefault;
        }

        result = result[key];
        if (result === undefined) {
            return defaultValue as TDefault;
        }
    }

    return result as PathValue<TObject, TPath> | TDefault;
}

function isObjectLike(value: unknown): value is Record<PropertyKey, unknown> {
    return typeof value === 'object' && isDefined(value);
}

function isIntegerLike(value: string): value is `${number}` {
    const number = Number(value);
    return Number.isInteger(number) && String(number) === value;
}
