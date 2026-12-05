/**
 * Источник: @tplatform/effector/src/dialogs/create-dialog-hoc.tsx
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: типизированные диалоги без локального useState; закрытие идёт через модель (V-06, FE-04).
 * cut: собственный рендер без UI-кита; README-примеры.
 * changed: обёртка рендерит Gravity `Dialog` (тема/фокус/Esc из uikit); закрытие из самого диалога
 *          выполняется через invokeFx (FE-03), чтобы побочный эффект шёл в scope модели.
 * sync: ручной diff с upstream; контракт `DialogProps` (args/api.close) не меняется.
 */
import {Dialog} from "@gravity-ui/uikit";
import type {Store} from "effector";
import {useStoreMap, useUnit} from "effector-react";
import {useCallback} from "react";

import {invokeFx} from "../invoke-fx";
import type {DialogId, DialogProps, DialogsMap} from "./types";

export function createDialogHoC($store: Store<DialogsMap>, api: {close: (id: DialogId) => void}) {
    /**
     * Создаёт React-компонент диалога на Gravity `Dialog`.
     *
     * Компонент рендерится только когда диалог открыт и получает инжектируемые props:
     * - `args` — payload, переданный в `open()` при открытии;
     * - `api.close` — закрывает диалог (для кнопок «Отмена»/«Закрыть»).
     *
     * Esc, клик по подложке и кнопка закрытия uikit ведут в `onClose` и проходят через
     * `invokeFx`, поэтому закрытие остаётся в scope модели.
     */
    return function dialog<TProps, TArgs>(
        id: DialogId<TArgs>,
        Cmp: (props: DialogProps<TProps, TArgs>) => React.JSX.Element | null,
    ) {
        return function DialogHost(componentProps: Omit<TProps, "args" | "api">) {
            const payload = useStoreMap({
                store: $store,
                fn: (dialogs, [dialogId]) => dialogs[dialogId] ?? null,
                keys: [id],
            });
            const runInvoke = useUnit(invokeFx);

            const close = useCallback(() => {
                api.close(id);
            }, []);

            const closeFromDialog = useCallback(() => {
                void runInvoke(() => {
                    api.close(id);
                });
            }, [runInvoke]);

            if (!payload) {
                return null;
            }

            const props = {
                ...componentProps,
                args: payload.args,
                api: {close},
            } as DialogProps<TProps, TArgs>;

            return (
                <Dialog
                    open
                    onClose={closeFromDialog}
                    hasCloseButton={false}
                    maxWidth="m"
                    aria-label={id.description ?? "Диалог"}
                >
                    <Cmp {...props} />
                </Dialog>
            );
        };
    };
}
