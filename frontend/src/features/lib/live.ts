import { useEffect, useState } from "react";

import { useRead } from "../../shared/lib";

type Page<T> = { items?: T[]; nextPageToken?: string; totalCount?: number };

const PAGE_SIZE = 25;

type PageQuery = { pageToken?: string; pageSize?: number };

export function useLiveList<Q extends PageQuery, T>({
  load,
  query,
  revision,
}: {
  load: (
    query: Omit<Q, "pageToken" | "pageSize"> & PageQuery,
    signal?: AbortSignal,
  ) => Promise<Page<T>>;
  query: Omit<Q, "pageToken" | "pageSize"> | null;
  revision: number;
}) {
  const key = query === null ? null : JSON.stringify(query);
  const [state, setState] = useState({ key, revision, tokens: [""] });
  useEffect(() => {
    if (state.key !== key || state.revision !== revision) {
      setState({ key, revision, tokens: [""] });
    }
  }, [key, revision, state.key, state.revision]);

  const tokens =
    state.key === key && state.revision === revision ? state.tokens : [""];
  const token = tokens[tokens.length - 1] ?? "";
  const result = useRead(
    key === null ? null : JSON.stringify([key, token, revision]),
    (signal) => {
      if (query === null) throw new Error("Запрос без фильтра.");
      return load({ ...query, pageToken: token, pageSize: PAGE_SIZE }, signal);
    },
  );
  const total = result.data?.totalCount;

  return {
    items: result.data?.items ?? [],
    loading: result.loading,
    error: result.error,
    page: tokens.length,
    total,
    totalPages:
      total === undefined ? undefined : Math.max(1, Math.ceil(total / PAGE_SIZE)),
    hasNext: Boolean(result.data?.nextPageToken),
    next: () => {
      const next = result.data?.nextPageToken;
      if (next) setState({ key, revision, tokens: [...tokens, next] });
    },
    prev: () => {
      if (tokens.length > 1) {
        setState({ key, revision, tokens: tokens.slice(0, -1) });
      }
    },
    reload: token ? () => setState({ key, revision, tokens: [""] }) : result.refresh,
  };
}

export function useLiveRead<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  revision: number,
) {
  const result = useRead(
    key === null ? null : JSON.stringify([key, revision]),
    load,
  );

  return { ...result, reload: result.refresh };
}
