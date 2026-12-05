/**
 * Источник: @tplatform/effector/src/dialogs/__specs__/create-dialog-id.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: диалоги закреплены тестами (V-11, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; expect-type → expectTypeOf; EmptyObject → локальный тип.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {createEvent, type EventCallable} from "effector";
import {describe, expect, expectTypeOf, it, vi} from "vitest";

import {createDialogId, type DialogId} from "..";

vi.mock("@gravity-ui/uikit", () => ({
    Dialog: ({children}: {children?: unknown}) => children ?? null,
}));

describe('createDialogId', () => {
    it('should create DialogId with void type by default', () => {
        const id = createDialogId();
        expectTypeOf(id).toBeSymbol();
        expectTypeOf(id).toEqualTypeOf<DialogId<void>>();
    });

    it('should allow calling event without args when DialogId has void type', () => {
        const id = createDialogId();
        expect(id).toBeDefined();

        // EventCallable<never> нельзя вызвать без аргументов
        // Это компилируется только с void, с never была бы ошибка типов
        const open = createEvent<typeof id extends DialogId<infer T> ? T : never>();
        expectTypeOf(open).toEqualTypeOf<EventCallable<void>>();

        // Можно вызвать без аргументов
        open();
    });

    it('should create DialogId with a string', () => {
        const id = createDialogId('test');
        expectTypeOf(id).toBeSymbol();
        expectTypeOf(id).toEqualTypeOf<DialogId<void>>();
    });

    it('should create DialogId with a string and a type', () => {
        const id = createDialogId<{foo: string}>('test');
        expectTypeOf(id).toBeSymbol();
        expectTypeOf(id).toEqualTypeOf<DialogId<{foo: string}>>();
    });

    it('should create unique DialogId', () => {
        const id1 = createDialogId();
        const id2 = createDialogId();
        expect(id1).not.toBe(id2);
    });

    it('should create unique DialogId with same string', () => {
        const id1 = createDialogId<{foo: string}>('DIALOG_ID');
        const id2 = createDialogId<{foo: string}>('DIALOG_ID');
        expect(id1).not.toBe(id2);
    });
});
