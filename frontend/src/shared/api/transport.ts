import {
  ABORTED_CODE,
  ApiError,
  describeError,
  MESSAGES,
  resolveCode,
  UNAVAILABLE_CODE,
} from "./errors";

export type TransportMethod = "GET" | "POST" | "PATCH" | "DELETE";

export type TransportInit = {
  method: TransportMethod;
  anonymous?: boolean;
  query?: Record<string, unknown>;
  body?: unknown;
};

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type TransportDeps = {
  getToken: () => string | null;
  onUnauthorized: () => void;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
};

export type Transport = <T>(
  path: string,
  init: TransportInit,
  signal?: AbortSignal,
) => Promise<T>;

const DEFAULT_TIMEOUT_MS = 15_000;
const BASE_PATH = "/v1/";
const NO_CONTENT_STATUSES = new Set([204, 205, 304]);
const OFFLINE_MESSAGE = "Нет связи. Проверьте подключение и повторите.";

type RpcStatus = {
  code?: number;
  message?: string;
};

export function createTransport(deps: TransportDeps): Transport {
  const { getToken, onUnauthorized, timeoutMs = DEFAULT_TIMEOUT_MS } = deps;
  const send: FetchLike = deps.fetchImpl ?? ((input, init) => fetch(input, init));

  function classifyFailure(
    signal: AbortSignal | undefined,
    combined: AbortSignal,
    token: string | null | undefined,
  ): ApiError | DOMException {
    if (token !== undefined && getToken() !== token) {
      return new DOMException("Сессия изменена", "AbortError");
    }

    if (signal?.aborted) {
      return new ApiError("aborted", ABORTED_CODE, "Запрос отменён.");
    }

    if (combined.aborted) {
      return new ApiError(
        "timeout",
        UNAVAILABLE_CODE,
        MESSAGES[UNAVAILABLE_CODE] ?? "Сервис временно недоступен.",
      );
    }

    return new ApiError("network", UNAVAILABLE_CODE, OFFLINE_MESSAGE);
  }

  return async function request<T>(
    path: string,
    init: TransportInit,
    signal?: AbortSignal,
  ): Promise<T> {
    const token = init.anonymous ? undefined : getToken();
    const query = buildQuery(init.query);
    const url = `${BASE_PATH}${path}${query ? `?${query}` : ""}`;
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let response: Response;

    try {
      response = await send(url, {
        method: init.method,
        signal: combined,
        cache: "no-store",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch {
      throw classifyFailure(signal, combined, token);
    }

    if (token !== undefined && getToken() !== token) {
      throw new DOMException("Сессия изменена", "AbortError");
    }

    if (!response.ok) {
      const status = await readRpcStatus(response);

      if (token !== undefined && getToken() !== token) {
        throw new DOMException("Сессия изменена", "AbortError");
      }

      const code = resolveCode(response.status, status.code);

      if (code === 16 && token) {
        onUnauthorized();
      }

      throw new ApiError(
        "http",
        code,
        describeError(code, status.message?.trim(), Boolean(token)),
        response.headers.get("x-request-id") ?? undefined,
      );
    }

    if (NO_CONTENT_STATUSES.has(response.status)) {
      return undefined as T;
    }

    const text = await response.text();

    if (!text) {
      return undefined as T;
    }

    return JSON.parse(text) as T;
  };
}

function buildQuery(query: Record<string, unknown> | undefined): string {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === "") {
      continue;
    }

    params.set(key, String(value));
  }

  return params.toString();
}

async function readRpcStatus(response: Response): Promise<RpcStatus> {
  const text = await response.text();

  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text) as RpcStatus;
  } catch {
    return {};
  }
}
