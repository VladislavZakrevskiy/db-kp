/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-errors.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки формы/поля (V-10, FE-04).
 * cut: ничего.
 * changed: @tplatform/common → локальные guards.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {useStoreMap} from 'effector-react';

import type {FieldError, FormModel, Paths} from '../../core';

export function useErrors<TForm extends Record<PropertyKey, unknown>, TPath extends Paths<TForm>>(
    {$errors}: FormModel<TForm>,
    name: TPath
): FieldError[] | null {
    return useStoreMap({
        store: $errors,
        keys: [name],
        defaultValue: null,
        fn: (errors, [name]) => errors[name] ?? null,
    });
}
