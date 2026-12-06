/**
 * Источник: @tplatform/effector/src/invoke-fx/invoke-fx.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: побочный эффект внутри scope — abort и teardown без watch (V-05, FE-03).
 * cut: README; спека перенесена отдельным файлом.
 * changed: ничего в поведении.
 * sync: ручной diff с upstream; сигнатура callback не меняется.
 */
import {createEffect} from 'effector';

export const invokeFx = createEffect((callback?: VoidFunction) => callback?.());
