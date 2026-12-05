/**
 * Источник: @tplatform/effector/src/create-abortable-effect/create-abortable-effect.ts
 * upstream: arcadia/taxi/frontend/packages/tplatform-effector @ 2026-12-11
 * reason: отмена предыдущего запроса и отсев устаревших ответов (FE-03, FE-05).
 * cut: README (JSDoc в коде сохранён).
 * changed: импорты объединены; поведение и набор latest* не меняются.
 * sync: ручной diff с upstream; контракт {effectFx, reset} стабилен.
 */
import {attach, createEffect, createStore, type Effect, sample, type Unit} from "effector";

type Options<Params, Result> = {
    effectFx: Effect<{params: Params; signal: AbortSignal}, Result>;
    reset: Unit<unknown>[];
};

type Request<Params> = {params: Params; controller: AbortController};

/**
 * Отменяет предыдущий запрос при новом запуске или сбросе и фильтрует устаревшие результаты.
 * @param options — Эффект с поддержкой AbortSignal и сигналы сброса.
 * @returns Эффект со штатными событиями и расширениями latestDoneData, latestFailData и latestPending для актуального запроса.
 */
export function createAbortableEffect<Params, Result>({effectFx: requestFx, reset}: Options<Params, Result>) {
    const runFx = attach({
        effect: requestFx,
        mapParams: ({params, controller}: Request<Params>) => ({params, signal: controller.signal}),
    });

    const prepareFx = createEffect((params: Params): Request<Params> => ({
        params,
        controller: new AbortController(),
    }));

    const effectFx = createEffect(async (params: Params) => runFx(await prepareFx(params)));

    const abortFx = createEffect((request: Request<Params> | null) => request?.controller.abort());

    const $request = createStore<Request<Params> | null>(null, {serialize: 'ignore'});

    const $isPending = createStore(false);

    sample({clock: prepareFx, source: $request, target: abortFx});

    sample({clock: prepareFx.doneData, target: $request});

    sample({clock: prepareFx.doneData, fn: () => true, target: $isPending});

    const invalidated = sample({clock: reset, source: $request});

    sample({clock: invalidated, target: abortFx});

    sample({clock: invalidated, fn: () => null, target: $request});

    const latestDoneData = sample({
        clock: runFx.done,
        source: $request,
        filter: isCurrentRequest,
        fn: (_, {result}) => result,
    });

    const latestFailData = sample({
        clock: runFx.fail,
        source: $request,
        filter: isCurrentRequest,
        fn: (_, {error}) => error,
    });

    sample({
        clock: runFx.finally,
        source: $request,
        filter: isCurrentRequest,
        fn: () => false,
        target: $isPending,
    });

    $isPending.reset(reset);

    return Object.assign(effectFx, {latestDoneData, latestFailData, latestPending: $isPending});
}

/**
 * Проверяет, что завершился текущий запрос и он не был отменён.
 * @param request — Текущий запрос.
 * @param payload — Параметры завершившегося запроса.
 * @returns Признак актуального запроса.
 */
function isCurrentRequest<Params>(request: Request<Params> | null, {params}: {params: Request<Params>}) {
    return request === params && !params.controller.signal.aborted;
}
