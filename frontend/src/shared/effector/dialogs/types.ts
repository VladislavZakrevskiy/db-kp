/**
 * Источник: @tplatform/effector/src/dialogs/types.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: типизированные диалоги на модели effector (V-11, FE-04).
 * cut: README.
 * changed: HOC рендерит Gravity Dialog и закрывает через invokeFx; типы и модель без изменений.
 * sync: ручной diff с upstream; публичный контракт не меняется.
 */
declare class DialogMetaClass<TArgs> {
    public _args: TArgs;
}

export type DialogId<T = unknown> = symbol & DialogMetaClass<T>;

export type DialogsMapValue<T = unknown> = {args: T};

export type DialogsMap = Record<DialogId, DialogsMapValue>;

export type DialogProps<TProps, TArgs> = TProps & {
    /** Payload, переданный при открытии диалога через `dialogsApi.open()`. Инжектируется HOC-ом автоматически. */
    args: TArgs;

    /**
     * API диалога. Инжектируется HOC-ом автоматически — не передавайте этот prop вручную.
     *
     * @example
     * function MyDialog(props: DialogProps<MyOwnProps, MyArgs>) {
     *   return <button onClick={props.api.close}>Отмена</button>;
     * }
     */
    api: {
        /** Закрывает диалог. */
        close: VoidFunction;
    };
};
