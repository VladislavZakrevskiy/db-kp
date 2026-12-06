/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-touched.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки формы/поля (V-10, FE-04).
 * cut: ничего.
 * changed: @tplatform/common → локальные guards.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {useStoreMap} from 'effector-react';

import type {FormModel, Paths} from '../../core';

export function useTouched<TForm extends Record<PropertyKey, unknown>>(
    {$touched}: FormModel<TForm>,
    name: Paths<TForm>
): boolean {
    return useStoreMap({
        store: $touched,
        keys: [name],
        defaultValue: false,
        fn: (touched, [name]) => !!touched[name],
    });
}
