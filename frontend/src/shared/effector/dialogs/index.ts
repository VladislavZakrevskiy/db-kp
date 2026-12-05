/**
 * Источник: @tplatform/effector/src/dialogs/index.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: типизированные диалоги на модели effector (V-11, FE-04).
 * cut: README.
 * changed: HOC рендерит Gravity Dialog и закрывает через invokeFx; типы и модель без изменений.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
export {createDialogId} from './create-dialog-id';
export {createDialogsModel} from './create-dialogs-model';
export type {DialogId, DialogProps} from './types';
