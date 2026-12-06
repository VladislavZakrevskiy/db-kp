/**
 * Источник: @tplatform/effector/src/forms/core/index.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: публичный API ядра форм (V-04, FE-04).
 * cut: applySchemaValidation, resolveTranslationsMap, translateFieldErrorMessage — схемы и i18n не вендорятся.
 * changed: состав экспортов сужен до базовой модели и типов; добавлен DeepPartial.
 * sync: ручной diff с upstream; экспорты не расширять без задачи.
 */
export {createForm} from './create-form';
export {normalizeErrorPath} from './lib/error-path';
export {getArrayDirtyPath} from './lib/get-array-dirty-path';
export type {
    CreateFormParams,
    DeepPartial,
    ErrorsMap,
    FieldError,
    FieldType,
    FormModel,
    FormUnits,
    Paths,
    PathValue,
    PathValuePair,
    RejectionPayload,
} from './types';
