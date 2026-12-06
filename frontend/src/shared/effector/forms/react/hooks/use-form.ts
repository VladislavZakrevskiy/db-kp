/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-form.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки формы/поля (V-10, FE-04).
 * cut: ничего.
 * changed: @tplatform/common → локальные guards.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {useUnit} from 'effector-react';
import {useCallback} from 'react';

import type {FormModel} from '../../core';

type UseFormResult = {
    isSubmitted: boolean;
    isDirty: boolean;
    onSubmit: () => void;
};

export function useForm<TForm extends Record<PropertyKey, unknown>>($$form: FormModel<TForm>): UseFormResult {
    const [onSubmit, isSubmitted, isDirty] = useUnit([$$form.submit, $$form.$isSubmitted, $$form.$isDirty]);

    const handleSubmit = useCallback(() => {
        onSubmit();
    }, [onSubmit]);

    return {
        onSubmit: handleSubmit,
        isSubmitted,
        isDirty,
    };
}
