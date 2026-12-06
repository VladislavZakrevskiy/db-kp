/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-value.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки формы/поля (V-10, FE-04).
 * cut: ничего.
 * changed: @tplatform/common → локальные guards.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {useStoreMap} from 'effector-react';

import type {FormModel, Paths, PathValue} from '../../core';
import {get} from '../lib/get';

export function useValue<TForm extends Record<PropertyKey, unknown>, TPath extends Paths<TForm>>(
    {$values}: FormModel<TForm>,
    name: TPath
): PathValue<TForm, TPath> {
    return useStoreMap({
        store: $values,
        keys: [name],
        fn: (values, [name]) => get(values, name),
    });
}
