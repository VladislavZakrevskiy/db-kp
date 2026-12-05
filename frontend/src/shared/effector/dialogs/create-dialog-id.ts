/**
 * Источник: @tplatform/effector/src/dialogs/create-dialog-id.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: типизированные диалоги на модели effector (V-11, FE-04).
 * cut: README.
 * changed: HOC рендерит Gravity Dialog и закрывает через invokeFx; типы и модель без изменений.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import type {DialogId} from './types';

export function createDialogId<T = void>(id?: string): DialogId<T> {
    return Symbol(id) as DialogId<T>;
}
