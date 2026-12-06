/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-dirty.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки формы/поля (V-10, FE-04).
 * cut: ничего.
 * changed: @tplatform/common → локальные guards.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {useStoreMap, useUnit} from 'effector-react';

import {type FormModel, getArrayDirtyPath, type Paths} from "../../core";

/**
 * Возвращает признак изменения поля с учётом ближайшего содержащего массива.
 *
 * @param form Модель формы.
 * @param name Путь к полю формы.
 * @returns Признак того, что поле или содержащий его массив изменены.
 */
export function useDirty<TForm extends Record<PropertyKey, unknown>>(
    form: FormModel<TForm>,
    name: Paths<TForm>
): boolean {
    const [values, initialValues] = useUnit([form.$values, form.$initialValues]);
    // Вложенное поле наследует dirty-состояние ближайшего массива.
    const dirtyPath = getArrayDirtyPath(name, values, initialValues) ?? name;

    return useStoreMap({
        store: form.$dirty,
        keys: [name, dirtyPath],
        defaultValue: false,
        fn: dirty => {
            // Сначала учитываем точный путь, затем нормализованный путь массива.
            return !!dirty[name] || Object.hasOwn(dirty, dirtyPath);
        },
    });
}
