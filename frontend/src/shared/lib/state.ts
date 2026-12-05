import {
  createEffect,
  createEvent,
  createStore,
  type Domain,
  type EventCallable,
  type Store,
  sample,
  withRegion,
} from "effector";
import { useUnit } from "effector-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { sessionChanged } from "../contracts";
import { createFailedEffectsMap, type FailedEffectsMap } from "../effector/failed";
import { useFactoryInstance } from "../effector/factories";
import { createForm } from "../effector/forms";
import { createPendingEffectsMap } from "../effector/pending";
import { $session, $sessionExpired } from "./session-storage";

sample({
  clock: [$session, $sessionExpired],
  fn: (): void => undefined,
  target: sessionChanged,
});

const ACTION_ERROR_FALLBACK = "Связь прервана. Проверьте состояние операции.";

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return true;

  return (
    typeof error === "object" &&
    error !== null &&
    "kind" in error &&
    error.kind === "aborted"
  );
}

function firstActionError(errors: FailedEffectsMap<Error>): string {
  for (const error of Object.values(errors)) {
    if (error && !isAbortError(error)) {
      return error instanceof Error && error.message
        ? error.message
        : ACTION_ERROR_FALLBACK;
    }
  }

  return "";
}

type ActionModel = {
  run: EventCallable<() => Promise<void>>;
  setNote: EventCallable<string>;
  $isPending: Store<boolean>;
  $errors: Store<FailedEffectsMap<Error>>;
  $note: Store<string>;
};

function createActionModel(domain: Domain): ActionModel {
  const run = createEvent<() => Promise<void>>({ domain });
  const setNote = createEvent<string>({ domain });

  const runFx = createEffect<() => Promise<void>, void, Error>({
    domain,
    handler: (command) => command(),
  });

  const $pendings = createPendingEffectsMap({
    domain,
    effectFx: runFx,
    getKey: () => "run",
  });
  const $errors = createFailedEffectsMap({
    domain,
    effectFx: runFx,
    getKey: () => "run",
  });
  const $isPending = $pendings.map((pendings) => pendings.run === true);

  const $note = createStore("", { domain });
  sample({ clock: setNote, target: $note });
  sample({ clock: run, fn: () => "", target: $note });

  sample({
    clock: run,
    source: $isPending,
    filter: (pending) => !pending,
    fn: (_, command) => command,
    target: runFx,
  });

  return { run, setNote, $isPending, $errors, $note };
}

export function useDraft<T extends Record<PropertyKey, unknown>>(initial: T) {
  const initialRef = useRef(initial);
  const factory = useCallback(
    (domain: Domain) =>
      withRegion(domain, () =>
        createForm<T>({ initialValues: () => initialRef.current }),
      ),
    [],
  );
  const form = useFactoryInstance(factory);
  return [useUnit(form.$values), useUnit(form.patch)] as const;
}

export function useAction() {
  const model = useFactoryInstance(createActionModel);
  const busy = useUnit(model.$isPending);
  const errors = useUnit(model.$errors);
  const note = useUnit(model.$note);
  const run = useUnit(model.run);
  const setNote = useUnit(model.setNote);
  return { run, busy, error: firstActionError(errors), note, setNote };
}

export function useRead<T>(
  key: string | null,
  loader: (signal: AbortSignal) => Promise<T>,
) {
  const latest = useRef(loader);
  latest.current = loader;
  const [rev, setRev] = useState(0);
  const refresh = useCallback(() => setRev((n) => n + 1), []);
  const tag = JSON.stringify([key, rev]);
  const [res, set] = useState<{ tag: string; data?: T; error?: string }>();
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    latest.current(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) set({ tag, data });
      },
      (e) => {
        if (
          !controller.signal.aborted &&
          !(e instanceof DOMException && e.name === "AbortError")
        )
          set({
            tag,
            error: e instanceof Error ? e.message : "Ошибка чтения.",
          });
      },
    );

    return () => controller.abort();
  }, [tag, key]);

  const value = key !== null && res?.tag === tag ? res : undefined;

  return {
    data: value?.data,
    error: value?.error,
    loading: key !== null && !value,
    refresh,
  };
}

type Page<T> = { items?: T[]; nextPageToken?: string; totalCount?: number };

export async function collect<T>(
  fetch: (token: string, signal: AbortSignal) => Promise<Page<T>>,
  signal: AbortSignal,
) {
  const items: T[] = [];
  let token = "";
  const seen = new Set<string>();

  do {
    if (seen.has(token)) throw new Error("Сервер повторил страницу.");
    seen.add(token);
    const page = await fetch(token, signal);
    items.push(...(page.items ?? []));
    token = page.nextPageToken ?? "";
  } while (token);

  return items;
}

export function useList<Q extends { pageToken?: string; pageSize?: number }, T>(
  fetch: (q: Q, s?: AbortSignal) => Promise<Page<T>>,
  query: Omit<Q, "pageToken" | "pageSize"> | null,
) {
  const key = query === null ? null : JSON.stringify(query);

  return useRead(key, (signal) =>
    collect(
      (pageToken, s) => fetch({ ...query, pageToken, pageSize: 100 } as Q, s),
      signal,
    ),
  );
}

const PAGE_SIZE = 25;

export function usePaged<
  Q extends { pageToken?: string; pageSize?: number },
  T,
>(
  fetch: (q: Q, s?: AbortSignal) => Promise<Page<T>>,
  query: Omit<Q, "pageToken" | "pageSize"> | null,
) {
  const key = JSON.stringify(query);
  const [pos, set] = useState({ key, tokens: [""] });
  const tokens = useMemo(
    () => (pos.key === key ? pos.tokens : [""]),
    [pos, key],
  );
  const token = tokens.at(-1)!;
  const result = useRead(
    query === null ? null : JSON.stringify([key, token]),
    (s) => fetch({ ...query, pageSize: PAGE_SIZE, pageToken: token } as Q, s),
  );
  const total = result.data?.totalCount;

  return {
    ...result,
    items: result.data?.items ?? [],
    page: tokens.length,
    total,
    totalPages:
      total === undefined ? undefined : Math.max(1, Math.ceil(total / PAGE_SIZE)),
    hasNext: !!result.data?.nextPageToken,
    next: () => {
      if (result.data?.nextPageToken)
        set({ key, tokens: [...tokens, result.data.nextPageToken] });
    },
    prev: () => set({ key, tokens: tokens.slice(0, -1) }),
    first: () => {
      set({ key, tokens: [""] });
      result.refresh();
    },
  };
}

const msk = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export const local = (iso?: string) =>
  iso ? msk.format(new Date(iso)).replace(" ", "T") : "";
export const today = () => local(new Date().toISOString()).slice(0, 10);
export const stamp = (localTime: string) =>
  new Date(localTime + ":00+03:00").toISOString();

export function bounds(date: string) {
  if (!date) return {};
  const start = new Date(date + "T00:00:00+03:00");

  return {
    startsAt: start.toISOString(),
    endsAt: new Date(+start + 86400000).toISOString(),
  };
}

export const fmt = (iso?: string) => (iso ? local(iso).replace("T", " ") : "—");

export const statusLabel = (s?: string) =>
  ({
    BOOKED: "Запланирована",
    IN_PROGRESS: "На приёме",
    COMPLETED: "Завершена",
    CANCELLED: "Отменена",
  })[s ?? ""] ??
  s ??
  "—";
