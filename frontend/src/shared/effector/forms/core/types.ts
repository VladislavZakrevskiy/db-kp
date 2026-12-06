/**
 * Источник: @tplatform/effector/src/forms/core/types.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: ядро форм: типы, пути, dirty-карта (V-10, FE-04).
 * cut: i18n-типы и экспорты удалены.
 * changed: @tplatform/common → локальные helpers; импорты объединены.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import type {EventCallable, Store, StoreWritable, Unit} from 'effector';

type Primitive = string | number | boolean | null | undefined;

/** Частичное обновление формы: рекурсивно необязательные поля. */
export type DeepPartial<T> = T extends (infer Item)[]
    ? DeepPartial<Item>[]
    : T extends object
      ? {[Key in keyof T]?: DeepPartial<T[Key]>}
      : T;

// Вспомогательный тип для уменьшения глубины
type Drop<T extends unknown[]> = T extends [unknown, ...infer U] ? U : [];

// Получение доступных индексов для массива
type ArrayIndices<T> = T extends readonly unknown[] ? `${number}` : never;

// Получение путей для массива
type ArrayPaths<T, Depth extends number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]> = Depth['length'] extends 0
    ? never
    : T extends readonly (infer U)[]
      ? ArrayIndices<T> | `${ArrayIndices<T>}.${Paths<U, Drop<Depth>>}`
      : never;

// Получение путей для объекта (не массива)
type ObjectPaths<T, Depth extends number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]> = Depth['length'] extends 0
    ? never
    : T extends object
      ? T extends readonly unknown[]
          ? never
          : {
                [K in keyof T & string]:
                    K | (NonNullable<T[K]> extends object ? `${K}.${Paths<NonNullable<T[K]>, Drop<Depth>>}` : never);
            }[keyof T & string]
      : never;

/**
 * Тип для получения всех возможных путей в объекте (с точечной нотацией)
 */
export type Paths<T, Depth extends number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]> = Depth['length'] extends 0
    ? never
    : T extends Primitive
      ? never
      : T extends readonly unknown[]
        ? ArrayPaths<T, Depth>
        : ObjectPaths<T, Depth>;

/**
 * Тип для получения типа значения по пути в объекте
 */
export type PathValue<T, P extends string> = P extends `${infer K}.${infer Rest}`
    ? K extends keyof T
        ? T[K] extends object | null | undefined
            ? | PathValue<Exclude<T[K], null | undefined>, Rest>
              | (undefined extends T[K] ? undefined : never)
              | (null extends T[K] ? undefined : never)
            : never
        : K extends `${number}`
          ? T extends Array<infer A>
              ? PathValue<A, Rest> | undefined
              : never
          : never
    : P extends keyof T
      ? T[P]
      : P extends `${number}`
        ? T extends Array<infer A>
            ? A | undefined
            : never
        : never;

/** Тип значения поля формы по строковому пути. */
export type FieldType<T, P extends string> = P extends `${infer K}.${infer Rest}`
    ? K extends keyof T
        ? FieldType<Exclude<T[K], null | undefined>, Rest>
        : K extends `${number}`
          ? T extends Array<infer A>
              ? FieldType<A, Rest>
              : never
          : never
    : P extends keyof T
      ? T[P]
      : P extends `${number}`
        ? T extends Array<infer A>
            ? A
            : never
        : never;

/** Полезная нагрузка события с путём к полю (focus, blur). */
export type PathPayload<TValue> = {
    [P in Paths<TValue>]: {
        path: P;
    };
}[Paths<TValue>];

/** Полезная нагрузка события с путём и значением поля (change, set). */
export type PathValuePair<TValue> = {
    [P in Paths<TValue>]: {
        path: P;
        value: FieldType<TValue, P>;
    };
}[Paths<TValue>];

/** Условие, при котором ошибки валидации показываются в UI. */
export type ValidationVisibilityCondition = 'submitted' | 'touched' | 'dirty' | 'validated';

/** Полезная нагрузка события `rejected` — значения формы и ошибки валидации. */
export type RejectionPayload<TValue extends Record<PropertyKey, unknown>> = {values: TValue; errors: ErrorsMap<TValue>};

/** Описание одной ошибки поля. */
export type FieldError = {
    /**
     * Имя ошибки (например, `ValidationError`).
     *
     * @deprecated Используйте `type`.
     */
    name?: string;
    /** Тип ошибки валидатора (например, `required`, `non_empty`). */
    type: string;
    /** Сообщение для пользователя. */
    message: string;
    /** Дополнительные данные от валидатора. */
    params?: Record<string, unknown>;
};

/** Карта «путь поля → изменено пользователем». */
export type DirtyMap<TValue extends Record<PropertyKey, unknown>> = Partial<Record<Paths<TValue>, boolean>>;

/** Карта «путь поля → поле теряло фокус». */
export type TouchedMap<TValue extends Record<PropertyKey, unknown>> = Partial<Record<Paths<TValue>, boolean>>;

/** Карта ошибок валидации по путям полей. */
export type ErrorsMap<TValue extends Record<PropertyKey, unknown>> = Partial<Record<Paths<TValue>, FieldError[]>>;

/** Юниты Effector базовой модели формы. */
export type FormUnits<TValue extends Record<PropertyKey, unknown>> = {
    // state
    $values: Store<TValue>;
    $focused: StoreWritable<string | null>;
    $initialValues: Store<TValue>;
    $errors: StoreWritable<ErrorsMap<TValue>>;
    $submitCount: StoreWritable<number>;
    $validationsCount: StoreWritable<number>;
    $isValidated: Store<boolean>;
    $dirty: StoreWritable<DirtyMap<TValue>>;
    $touched: StoreWritable<TouchedMap<TValue>>;
    $shouldShowValidation: Store<boolean>;

    // events
    submitted: EventCallable<TValue>;
    blured: EventCallable<PathPayload<TValue>>;
    focused: EventCallable<PathPayload<TValue>>;
    changed: EventCallable<PathValuePair<TValue>>;
    rejected: EventCallable<RejectionPayload<TValue>>;
    validated: EventCallable<void>;

    // methods
    load: EventCallable<TValue>;
    put: EventCallable<TValue>;
    patch: EventCallable<DeepPartial<TValue>>;
    set: EventCallable<PathValuePair<TValue>>;
    change: EventCallable<PathValuePair<TValue>>;
    validate: EventCallable<void>;
    submit: EventCallable<void>;
    reset: EventCallable<void>;
    resetErrors: EventCallable<void>;

    // computed
    $isValid: Store<boolean>;
    $isDirty: Store<boolean>;
    $isFocused: Store<boolean>;
    $isTouched: Store<boolean>;
    $isSubmitted: Store<boolean>;
};

/** Базовая модель формы — алиас для `FormUnits`. */
export type FormModel<TValue extends Record<PropertyKey, unknown>> = FormUnits<TValue>;

type InitialValueFactory<TValue> = () => TValue;

/** Параметры создания базовой формы. */
export type CreateFormParams<TValue extends Record<PropertyKey, unknown>> = {
    /** Начальные значения: объект, store или фабрика. */
    initialValues: Store<TValue> | TValue | InitialValueFactory<TValue>;
    /** События, по которым форма сбрасывается к начальным значениям. */
    resetOn?: Unit<unknown>[];
    /** Внешние события, по которым вызывается `validate()`. */
    validateOn?: Unit<unknown>[];
    /** Когда показывать ошибки валидации в UI. */
    showValidationOn?: ValidationVisibilityCondition[];
};
