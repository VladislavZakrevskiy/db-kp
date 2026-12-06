/**
 * Источник: @tplatform/effector/src/forms/core/create-form.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: базовая модель формы на effector (V-10, FE-04).
 * cut: applySchemaValidation, translations/i18n, forms-yup/valibot, README.
 * changed: deepmerge/object-path-immutable → локальные deep-merge/set-path; @tplatform/common → локальные helpers; i18n/stripUnknown/debounce убраны.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {combine, createEvent, createStore, type Event, is, sample, type StoreWritable} from "effector";
import {reset as resetAll} from 'patronum/reset';

import {deepMerge} from './lib/deep-merge';
import {getDirtyMap} from './lib/get-dirty-map';
import {setPath} from './lib/set-path';
import type {
    CreateFormParams,
    DeepPartial,
    DirtyMap,
    ErrorsMap,
    FormModel,
    PathPayload,
    PathValuePair,
    RejectionPayload,
    TouchedMap,
} from './types';

type FormState<TValue extends Record<PropertyKey, unknown>> = {
    dirty: DirtyMap<TValue>;
    initialValues: TValue;
    values: TValue;
};

/**
 * Создаёт базовую модель формы на Effector без привязки к конкретному валидатору.
 *
 * Валидация вызывается событиями `validate`/`submit` и результатом `validated`;
 * схемы Yup/Valibot в этот вендоренный слой не входят.
 *
 * @param params Начальные значения и настройки отображения валидации.
 * @returns Модель формы со stores, событиями и методами.
 */
export function createForm<TValue extends Record<PropertyKey, unknown>>({
    resetOn,
    validateOn,
    initialValues,
    showValidationOn = ['submitted', 'validated'],
}: CreateFormParams<TValue>): FormModel<TValue> {
    const submitted = createEvent<TValue>();
    const blured = createEvent<PathPayload<TValue>>();
    const focused = createEvent<PathPayload<TValue>>();
    const changed = createEvent<PathValuePair<TValue>>();
    const rejected = createEvent<RejectionPayload<TValue>>();

    const put = createEvent<TValue>();
    const load = createEvent<TValue>();
    const reset = createEvent<void>();
    const resetErrors = createEvent<void>();
    const patch = createEvent<DeepPartial<TValue>>();
    const submit = createEvent<void>();
    const set = createEvent<PathValuePair<TValue>>();
    const change = createEvent<PathValuePair<TValue>>();
    const validate = createEvent<void>();
    const validated = createEvent<void>();
    const formStateChanged = createEvent<{values: TValue; dirty: DirtyMap<TValue>}>();

    // Сохраняем готовый Store, а для значений и фабрики создаём внутренний Store.
    const $initialValues = is.store(initialValues)
        ? initialValues
        : typeof initialValues === 'function'
          ? createStore(initialValues())
          : createStore(initialValues);

    // ToDo
    // eslint-disable-next-line effector/no-getState
    const $values = createStore<TValue>($initialValues.getState());

    // Dirty сравниваем с последней загрузкой, а reset сохраняет исходный контракт initialValues.
    const $dirtyBaseline = createStore<TValue>($values.defaultState);

    const $focused = createStore<string | null>(null);

    const $submitCount = createStore(0);

    const $validationsCount = createStore(0);

    const $dirty = createStore<DirtyMap<TValue>>({});

    const $touched = createStore<TouchedMap<TValue>>({});

    const $errors = createStore<ErrorsMap<TValue>>({});

    const $isValid = $errors.map(state => {
        const values = Object.values(state);

        if (values.length === 0) {
            // Пустая карта ошибок означает валидную форму.
            return true;
        }

        // Непустая карта валидна, когда у каждого поля нет ошибок.
        return values.every(one => one && Object.keys(one).length === 0);
    });

    const $isDirty = $dirty.map(state => Object.keys(state).length > 0);

    const $isTouched = $touched.map(state => Object.keys(state).length > 0);

    const $isFocused = $focused.map(Boolean);

    const $isSubmitted = $submitCount.map(count => count > 0);

    const $isValidated = $validationsCount.map(count => count > 0);

    const $shouldShowValidation = combine(
        {
            isDirty: $isDirty,
            isSubmitted: $isSubmitted,
            isTouched: $isTouched,
            isValidated: $isValidated,
        },
        ({isDirty, isSubmitted, isTouched, isValidated}) => {
            const set = new Set(showValidationOn);

            return (
                (set.has('dirty') && isDirty) ||
                (set.has('submitted') && isSubmitted) ||
                (set.has('touched') && isTouched) ||
                (set.has('validated') && isValidated)
            );
        }
    );

    const $formState = combine({dirty: $dirty, initialValues: $dirtyBaseline, values: $values});

    if (typeof initialValues === 'function') {
        // Для фабрики получаем новую пару initial и current значений при каждом reset.
        sample({
            clock: reset,
            fn: () => initialValues(),
            target: [$initialValues as StoreWritable<TValue>, $values],
        });
    } else {
        // Store и статические initial values уже содержат актуальное состояние.
        sample({
            clock: reset,
            source: $initialValues,
            target: $values,
        });
    }

    sample({
        clock: load,
        target: [$values, $dirtyBaseline],
    });

    sample({
        clock: $initialValues,
        target: $dirtyBaseline,
    });

    sample({
        clock: reset,
        source: $initialValues,
        target: $dirtyBaseline,
    });

    sample({
        clock: change,
        source: $formState,
        fn: (state, payload) => getNextFormState(state, payload, payload.path),
        target: formStateChanged,
    });

    sample({
        clock: set,
        source: $formState,
        fn: (state, payload) => getNextFormState(state, payload),
        target: formStateChanged,
    });

    sample({
        clock: patch as Event<TValue>,
        source: $formState,
        fn: ({dirty, initialValues, values}, payload) => {
            const nextValues = deepMerge<TValue>(values, payload);

            return {
                values: nextValues,
                dirty: getDirtyMap(nextValues, initialValues, dirty),
            };
        },
        target: formStateChanged,
    });

    sample({
        clock: put,
        source: {dirty: $dirty, initialValues: $dirtyBaseline},
        fn: ({dirty, initialValues}, values) => ({
            values,
            dirty: getDirtyMap(values, initialValues, dirty),
        }),
        target: formStateChanged,
    });

    sample({
        clock: $dirtyBaseline,
        source: {dirty: $dirty, values: $values},
        fn: ({dirty, values}, nextInitialValues) => getDirtyMap(values, nextInitialValues, dirty),
        target: $dirty,
    });

    sample({
        clock: formStateChanged,
        fn: ({values}) => values,
        target: $values,
    });

    sample({
        clock: formStateChanged,
        fn: ({dirty}) => dirty,
        target: $dirty,
    });

    sample({
        clock: change,
        target: changed,
    });

    sample({
        clock: focused,
        fn: ({path}) => path,
        target: $focused,
    });

    sample({
        clock: blured,
        fn: () => null,
        target: $focused,
    });

    sample({
        clock: submit,
        source: $submitCount,
        fn: count => count + 1,
        target: $submitCount,
    });

    sample({
        clock: validate,
        source: $validationsCount,
        fn: count => count + 1,
        target: $validationsCount,
    });

    sample({
        clock: blured,
        source: $touched,
        fn: (state, {path}) => ({
            ...state,
            [path]: true,
        }),
        target: $touched,
    });

    resetAll({
        clock: [reset, load],
        target: [$dirty, $errors, $focused, $submitCount, $touched, $validationsCount],
    });

    resetAll({
        clock: resetErrors,
        target: $errors,
    });

    if (resetOn) {
        // Внешние события сбрасывают форму только при явно заданной настройке.
        sample({
            clock: resetOn,
            target: reset,
        });
    }

    if (validateOn) {
        // Внешние события запускают валидацию только при явно заданной настройке.
        sample({
            clock: validateOn,
            target: validate,
        });
    }

    const form = {
        $dirty,
        $errors,
        $values,
        $focused,
        $isDirty,
        $isValid,
        $touched,
        $isFocused,
        $isTouched,
        $isSubmitted,
        $submitCount,
        $isValidated,
        $validationsCount,
        $initialValues,
        $shouldShowValidation,

        put,
        load,
        set,
        reset,
        resetErrors,
        patch,
        blured,
        change,
        submit,
        changed,
        focused,
        rejected,
        validate,
        validated,
        submitted,
    };

    return form;
}

/**
 * Обновляет значения формы и пересчитывает список изменённых полей.
 *
 * @param state Текущее состояние значений и dirty-путей.
 * @param payload Путь изменяемого поля и новое значение.
 * @param dirtyPath Путь, который нужно добавить в dirty-карту.
 * @returns Новое состояние значений и dirty-путей.
 */
function getNextFormState<TValue extends Record<PropertyKey, unknown>>(
    {dirty, initialValues, values}: FormState<TValue>,
    {path, value}: PathValuePair<TValue>,
    dirtyPath?: PathValuePair<TValue>['path']
) {
    const nextValues = setPath(values, path, value);

    return {
        values: nextValues,
        dirty: getDirtyMap(nextValues, initialValues, dirty, dirtyPath),
    };
}
