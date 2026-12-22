import { useCallback, useEffect, useReducer, useRef, useState } from "react";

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

export function useDraft<T extends object>(initial: T) {
  return useReducer((draft: T, patch: Partial<T>) => ({ ...draft, ...patch }), initial);
}

export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  const run = useCallback(async (command: () => Promise<void>) => {
    // Повторный клик возможен до перерисовки кнопки.
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setNote("");
    try {
      await command();
    } catch (e) {
      if (!isAbortError(e)) setError(e instanceof Error && e.message ? e.message : ACTION_ERROR_FALLBACK);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  return { run, busy, error, note, setNote };
}

export function useRead<T>(
  key: string | null,
  loader: (signal: AbortSignal) => Promise<T>,
  { keepOnRefresh = false } = {},
) {
  const latest = useRef(loader);
  latest.current = loader;
  const [rev, setRev] = useState(0);
  const refresh = useCallback(() => setRev((n) => n + 1), []);
  const tag = JSON.stringify([key, keepOnRefresh ? 0 : rev]);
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
  }, [tag, key, rev]);

  const value = key !== null && res?.tag === tag ? res : undefined;

  return {
    data: value?.data,
    error: value?.error,
    loading: key !== null && !value,
    refresh,
  };
}

export type Page<T> = { items?: T[]; nextPageToken?: string; totalCount?: number };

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
