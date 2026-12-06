/**
 * Источник: @tplatform/effector/src/forms/{core,react}/index.ts (локальная агрегация)
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: единая точка импорта форм для page/feature-моделей (FE-11), без глубоких путей (V-10, FE-04).
 * cut: ничего.
 * changed: агрегирующий barrel добавлен локально; upstream импортируется по subpath.
 * sync: состав экспортов совпадает с core/index.ts и react/index.ts; расширять вместе с ними.
 */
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
} from "./core";
export {createForm} from "./core";
export {getArrayDirtyPath} from "./core";
export {normalizeErrorPath} from "./core";
export type {FormField} from "./react";
export {useField} from "./react";
export {useForm} from "./react";
