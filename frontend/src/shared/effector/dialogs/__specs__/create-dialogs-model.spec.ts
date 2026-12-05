/**
 * Источник: @tplatform/effector/src/dialogs/__specs__/create-dialogs-model.spec.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: диалоги закреплены тестами (V-11, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; expect-type → expectTypeOf; EmptyObject → локальный тип.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {allSettled, fork} from 'effector';
import {describe, expect, it, vi} from "vitest";

import {createDialogId, createDialogsModel} from '..';

vi.mock("@gravity-ui/uikit", () => ({
    Dialog: ({children}: {children?: unknown}) => children ?? null,
}));

const {$dialogs, dialogsApi, createDialog} = createDialogsModel();

describe('dialogs model', () => {
    it('$dialogs should be empty by default', () => {
        const scope = fork({});
        expect(scope.getState($dialogs)).toStrictEqual({});
    });

    it('should add dialog to $dialogs when dialogs.open occurs', async () => {
        const TEST_DIALOG_ID = createDialogId();

        const scope = fork({
            values: [[$dialogs, {}]],
        });

        await allSettled(dialogsApi.open, {
            params: {id: TEST_DIALOG_ID, args: {foo: 'bar'}},
            scope,
        });

        expect(scope.getState($dialogs)).toStrictEqual({
            [TEST_DIALOG_ID]: {
                args: {foo: 'bar'},
            },
        });
    });

    it('should remove entry from $dialogs when dialogs.close occurs', async () => {
        const TEST_DIALOG_ID = createDialogId();

        const scope = fork({
            values: [
                [
                    $dialogs,
                    {
                        [TEST_DIALOG_ID]: {},
                    },
                ],
            ],
        });

        await allSettled(dialogsApi.close, {
            params: TEST_DIALOG_ID,
            scope,
        });

        expect(scope.getState($dialogs)).toStrictEqual({});
    });

    it('should reset $dialogs when dialogs.closeAll occurs', async () => {
        const DIALOG_ONE_ID = createDialogId();
        const DIALOG_TWO_ID = createDialogId();

        const scope = fork({
            values: [
                [
                    $dialogs,
                    {
                        [DIALOG_ONE_ID]: {},
                        [DIALOG_TWO_ID]: {},
                    },
                ],
            ],
        });

        await allSettled(dialogsApi.closeAll, {
            scope,
        });

        expect(scope.getState($dialogs)).toStrictEqual({});
    });
});

describe('createDialog', () => {
    it('open() should add dialog to $dialogs', async () => {
        const TEST_DAILOG_ID = createDialogId();
        const testDialog = createDialog(TEST_DAILOG_ID);

        const scope = fork({
            values: [[$dialogs, {}]],
        });

        await allSettled(testDialog.open, {
            scope,
        });

        expect(scope.getState($dialogs)).toStrictEqual({
            [TEST_DAILOG_ID]: {
                args: undefined,
            },
        });
    });

    it('open() should not open dialog when its already open', async () => {
        const TEST_DAILOG_ID = createDialogId<{foo: string}>();
        const testDialog = createDialog(TEST_DAILOG_ID);

        const scope = fork({
            values: [[$dialogs, {}]],
        });

        await allSettled(testDialog.open, {
            scope,
            params: {
                foo: 'bar',
            },
        });

        await allSettled(testDialog.open, {
            scope,
            params: {
                foo: 'baz',
            },
        });

        expect(scope.getState($dialogs)).toStrictEqual({
            [TEST_DAILOG_ID]: {
                args: {
                    foo: 'bar',
                },
            },
        });
    });

    it('close() should remove dialogs from $dialogss', async () => {
        const TEST_DIALOG_ID = createDialogId();
        const testDialog = createDialog(TEST_DIALOG_ID);

        const scope = fork({
            values: [
                [
                    $dialogs,
                    {
                        [TEST_DIALOG_ID]: {},
                    },
                ],
            ],
        });

        await allSettled(testDialog.close, {
            scope,
        });

        expect(scope.getState($dialogs)).toStrictEqual({});
    });

    it(`should return dialog $open state`, async () => {
        const TEST_DIALOG_ID = createDialogId();
        const testDialog = createDialog(TEST_DIALOG_ID);

        const scope = fork({
            values: [[$dialogs, {}]],
        });

        expect(scope.getState(testDialog.$open)).toBeFalsy();

        await allSettled(testDialog.open, {
            scope,
        });

        expect(scope.getState(testDialog.$open)).toBeTruthy();
    });

    it(`should return dialog $args state`, async () => {
        const TEST_DIALOG_ID = createDialogId<{foo: string}>();
        const testDialog = createDialog(TEST_DIALOG_ID);
        const args = {foo: 'bar'};

        const scope = fork({
            values: [[$dialogs, {}]],
        });

        await allSettled(testDialog.open, {
            scope,
            params: args,
        });

        expect(scope.getState(testDialog.$args)).toBe(args);
    });
});
