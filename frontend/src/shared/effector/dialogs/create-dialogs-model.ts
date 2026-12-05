/**
 * Источник: @tplatform/effector/src/dialogs/create-dialogs-model.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: типизированные диалоги на модели effector (V-11, FE-04).
 * cut: README.
 * changed: HOC рендерит Gravity Dialog и закрывает через invokeFx; типы и модель без изменений.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
import {createApi, createEvent, createStore, sample} from 'effector';

import {createDialogHoC} from './create-dialog-hoc';
import type {DialogId, DialogsMap} from './types';

export function createDialogsModel() {
    const $dialogs = createStore<DialogsMap>({});

    const dialogsApi = createApi($dialogs, {
        open: <T>(dialogs: DialogsMap, {id, args}: {id: DialogId<T>; args: T}) => ({
            ...dialogs,
            [id]: {
                args,
            },
        }),
        close: <T>(dialogs: DialogsMap, id: DialogId<T>) => {
            const next = {...dialogs};
            delete next[id];

            return next;
        },
        closeAll: () => ({}),
    });

    /**
     * @example
     * type ExampleDialogPayload = {
     *      confirmText: string;
     *      cancelText: string;
     * };
     *
     * const EXAMPLE_DIALOG_ID = createDialogId();
     *
     * const exampleDialog = createDialog(EXAMPLE_DIALOG_ID);
     *
     * exampleDialog.open({
     *      confirmText: 'confirmText',
     *      cancelText: 'cancelText',
     * });
     */
    function createDialog<T>(id: DialogId<T>) {
        const open = createEvent<T>();
        const close = createEvent();

        const $open = $dialogs.map(state => !!state[id]);
        const $args = $dialogs.map(state => (state[id]?.args as T) ?? null);

        sample({
            clock: open,
            source: $open,
            filter: isOpen => !isOpen,
            fn: (_, args) => ({id, args}),
            target: dialogsApi.open,
        });

        sample({
            clock: close,
            fn: () => id,
            target: dialogsApi.close,
        });

        return {
            open,
            close,
            $open,
            $args,
        };
    }

    return {
        $dialogs,
        dialogsApi,
        createDialog,
        dialog: createDialogHoC($dialogs, {
            close: dialogsApi.close,
        }),
    };
}
