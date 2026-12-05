/**
 * Источник: @tplatform/effector/src/dialogs/__specs__/create-dialog-hoc.spec.tsx
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: диалоги закреплены тестами (V-11, FE-04).
 * cut: ничего.
 * changed: @rstest/core → vitest; rs → vi; expect-type → expectTypeOf; EmptyObject → локальный тип.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {createStore, fork} from 'effector';
import {Provider} from 'effector-react';
import type {PropsWithChildren} from 'react';
import {afterEach, describe, expect, it, vi} from "vitest";

import {createDialogHoC} from '../create-dialog-hoc';
import {createDialogId} from '../create-dialog-id';
import type {DialogProps, DialogsMap} from '../types';

type EmptyObject = Record<string, never>;

// @gravity-ui/uikit в Vitest приходит как внешний ESM и тянет .css, который Node не грузит.
// Проверяем контракт HOC (render/args/api.close); сам Gravity Dialog проверяется e2e-визуалом.
vi.mock("@gravity-ui/uikit", () => ({
    Dialog: ({children}: {children?: unknown}) => children ?? null,
}));

describe('createDialogHoC', () => {
    afterEach(() => {
        cleanup();
    });

    it('renders null when dialog is not in store', () => {
        const $dialogs = createStore<DialogsMap>({});
        const dialog = createDialogHoC($dialogs, {close: vi.fn()});
        const DIALOG_ID = createDialogId();

        const TestDialog = dialog(DIALOG_ID, function TestDialog() {
            return <div>Content</div>;
        });

        const {wrapper} = createTestScope($dialogs, {});

        const {container} = render(<TestDialog />, {wrapper});

        expect(container.firstChild).toBeNull();
    });

    it('renders component when dialog is in store', () => {
        const $dialogs = createStore<DialogsMap>({});
        const dialog = createDialogHoC($dialogs, {close: vi.fn()});
        const DIALOG_ID = createDialogId();

        const TestDialog = dialog(DIALOG_ID, function TestDialog() {
            return <div>Content</div>;
        });

        const {wrapper} = createTestScope($dialogs, {[DIALOG_ID]: {args: undefined}});

        render(<TestDialog />, {wrapper});

        expect(screen.getByText('Content')).toBeDefined();
    });

    it('passes args from store to wrapped component', () => {
        const $dialogs = createStore<DialogsMap>({});
        const dialog = createDialogHoC($dialogs, {close: vi.fn()});
        const DIALOG_ID = createDialogId<{message: string}>();

        const TestDialog = dialog(DIALOG_ID, function TestDialog(props: DialogProps<EmptyObject, {message: string}>) {
            return <div>{props.args.message}</div>;
        });

        const {wrapper} = createTestScope($dialogs, {[DIALOG_ID]: {args: {message: 'Hello World'}}});

        render(<TestDialog />, {wrapper});

        expect(screen.getByText('Hello World')).toBeDefined();
    });

    it('passes own props to wrapped component', () => {
        const $dialogs = createStore<DialogsMap>({});
        const dialog = createDialogHoC($dialogs, {close: vi.fn()});
        const DIALOG_ID = createDialogId();

        const TestDialog = dialog(DIALOG_ID, function TestDialog(props: DialogProps<{label: string}, void>) {
            return <div>{props.label}</div>;
        });

        const {wrapper} = createTestScope($dialogs, {[DIALOG_ID]: {args: undefined}});

        render(<TestDialog label="My Label" />, {wrapper});

        expect(screen.getByText('My Label')).toBeDefined();
    });

    describe('api', () => {
        it('calls api.close when invoked', () => {
            const $dialogs = createStore<DialogsMap>({});
            const close = vi.fn();
            const dialog = createDialogHoC($dialogs, {close});
            const DIALOG_ID = createDialogId();

            const TestDialog = dialog(DIALOG_ID, function TestDialog(props: DialogProps<EmptyObject, void>) {
                return <button onClick={props.api.close}>Close</button>;
            });

            const {wrapper} = createTestScope($dialogs, {[DIALOG_ID]: {args: undefined}});

            render(<TestDialog />, {wrapper});

            fireEvent.click(screen.getByRole('button', {name: 'Close'}));

            expect(close).toHaveBeenCalledTimes(1);
        });

        it('passes the dialog id to api.close', () => {
            const $dialogs = createStore<DialogsMap>({});
            const close = vi.fn();
            const dialog = createDialogHoC($dialogs, {close});
            const DIALOG_ID = createDialogId();

            const TestDialog = dialog(DIALOG_ID, function TestDialog(props: DialogProps<EmptyObject, void>) {
                return <button onClick={props.api.close}>Close</button>;
            });

            const {wrapper} = createTestScope($dialogs, {[DIALOG_ID]: {args: undefined}});

            render(<TestDialog />, {wrapper});

            fireEvent.click(screen.getByRole('button', {name: 'Close'}));

            expect(close).toHaveBeenCalledWith(DIALOG_ID);
        });

        it('closes only its own dialog when multiple dialogs are open', () => {
            const $dialogs = createStore<DialogsMap>({});
            const close = vi.fn();
            const dialog = createDialogHoC($dialogs, {close});
            const DIALOG_ID_1 = createDialogId();
            const DIALOG_ID_2 = createDialogId();

            const TestDialog1 = dialog(DIALOG_ID_1, function TestDialog1(props: DialogProps<EmptyObject, void>) {
                return <button onClick={props.api.close}>Close 1</button>;
            });

            const TestDialog2 = dialog(DIALOG_ID_2, function TestDialog2(props: DialogProps<EmptyObject, void>) {
                return <button onClick={props.api.close}>Close 2</button>;
            });

            const {wrapper} = createTestScope($dialogs, {
                [DIALOG_ID_1]: {args: undefined},
                [DIALOG_ID_2]: {args: undefined},
            });

            render(
                <>
                    <TestDialog1 />
                    <TestDialog2 />
                </>,
                {wrapper}
            );

            fireEvent.click(screen.getByRole('button', {name: 'Close 2'}));

            expect(close).toHaveBeenCalledWith(DIALOG_ID_2);
            expect(close).not.toHaveBeenCalledWith(DIALOG_ID_1);
        });
    });
});

function createTestScope($dialogs: ReturnType<typeof createStore<DialogsMap>>, state: DialogsMap) {
    const scope = fork({values: [[$dialogs, state]]});

    function wrapper({children}: PropsWithChildren) {
        return <Provider value={scope}>{children}</Provider>;
    }

    return {scope, wrapper};
}
