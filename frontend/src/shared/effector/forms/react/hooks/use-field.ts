/**
 * Источник: @tplatform/effector/src/forms/react/hooks/use-field.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: React-хуки формы/поля (V-10, FE-04).
 * cut: ничего.
 * changed: @tplatform/common → локальные guards.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {useUnit} from 'effector-react';
import {useMemo} from 'react';

import type {FieldError, FieldType, FormModel, Paths, PathValue} from '../../core';
import {useDirty} from './use-dirty';
import {useErrors} from './use-errors';
import {useFocused} from './use-focused';
import {useTouched} from './use-touched';
import {useValue} from './use-value';

export type FormField<TValue, TFieldType> = {
    value: TValue;
    dirty: boolean;
    touched: boolean;
    focused: boolean;
    isValid: boolean;
    validationState?: 'invalid';
    errors: FieldError[] | null;
    errorMessage?: string;
    onChange: (value: TFieldType) => void;
    onFocus: () => void;
    onBlur: () => void;
};

export function useField<TForm extends Record<PropertyKey, unknown>, TPath extends Paths<TForm>>(
    form: FormModel<TForm>,
    path: TPath
): FormField<PathValue<TForm, TPath>, FieldType<TForm, TPath>> {
    const value = useValue(form, path);

    const dirty = useDirty(form, path);

    const touched = useTouched(form, path);

    const errors = useErrors(form, path);

    const focused = useFocused(form, path);

    const shouldShowValidation = useUnit(form.$shouldShowValidation);

    const isInvalid = !!errors?.length && !!shouldShowValidation;

    const isValid = !isInvalid;

    const validationState = isInvalid ? ('invalid' as const) : undefined;

    const errorMessage = isInvalid ? errors[0]?.message : undefined;

    const handlers = useUnit({
        change: form.change,
        blur: form.blured,
        focus: form.focused,
    });

    const {onChange, onBlur, onFocus} = useMemo(() => {
        function onChange(value: FieldType<TForm, TPath>) {
            handlers.change({path: path, value});
        }

        function onBlur() {
            handlers.blur({path: path});
        }

        function onFocus() {
            handlers.focus({path: path});
        }

        return {
            onBlur,
            onFocus,
            onChange,
        };
    }, [handlers, path]);

    return {
        value,
        dirty,
        errors,
        touched,
        focused,
        isValid,
        validationState,
        errorMessage,
        onChange,
        onFocus,
        onBlur,
    };
}
