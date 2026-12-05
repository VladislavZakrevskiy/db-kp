const keys = new Map<string, string>();

export async function withRequestId<TBody extends object, TResult>(
  action: string,
  body: TBody,
  send: (body: TBody & { requestId: string }) => Promise<TResult>,
): Promise<TResult> {
  const explicit = (body as { requestId?: string }).requestId;

  if (explicit) {
    return send(body as TBody & { requestId: string });
  }

  const key = `${action}|${JSON.stringify(body)}`;
  const requestId = keys.get(key) ?? crypto.randomUUID();
  keys.set(key, requestId);
  const result = await send({ ...body, requestId });
  keys.delete(key);
  return result;
}
