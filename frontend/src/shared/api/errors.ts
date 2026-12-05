export type ApiErrorKind = "network" | "timeout" | "http" | "aborted";

export const MESSAGES: Record<number, string> = {
  3: "Проверьте введённые данные.",
  5: "Объект не найден.",
  6: "Такая запись уже существует.",
  7: "Недостаточно прав для этого действия.",
  9: "Действие невозможно в текущем состоянии.",
  10: "Данные изменились. Перечитайте их перед повторной отправкой.",
  13: "Не удалось подтвердить операцию. Перечитайте данные.",
  14: "Сервис временно недоступен.",
  16: "Войдите в систему заново.",
};

export const UNKNOWN_CODE = 13;
export const UNAVAILABLE_CODE = 14;
export const ABORTED_CODE = 13;

const HTTP_STATUS_TO_CODE: Record<number, number> = {
  400: 3,
  401: 16,
  403: 7,
  404: 5,
  409: 10,
};

export function resolveCode(status: number, bodyCode?: number): number {
  return bodyCode ?? HTTP_STATUS_TO_CODE[status] ?? UNKNOWN_CODE;
}

export function describeError(
  code: number,
  detail: string | undefined,
  hasToken: boolean,
): string {
  return [
    MESSAGES[code] ?? "Ошибка сервера.",
    code === 16 && !hasToken ? "Неверные данные для входа." : detail,
  ]
    .filter(Boolean)
    .join(" ");
}

export class ApiError extends Error {
  constructor(
    public kind: ApiErrorKind,
    public code: number,
    message: string,
    public requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
