const drafts = new Map<string, unknown>();

let returnTo: string | null = null;

function isInternalPath(path: string): boolean {
  return path.startsWith("/") && !path.startsWith("//");
}

export function saveDraft<T>(key: string, value: T): void {
  drafts.set(key, value);
}

export function readDraft<T>(key: string): T | undefined {
  return drafts.get(key) as T | undefined;
}

export function dropDraft(key: string): void {
  drafts.delete(key);
}

export function clearDrafts(): void {
  drafts.clear();
}

export function rememberReturnTo(path: string): void {
  returnTo = isInternalPath(path) ? path : null;
}

export function takeReturnTo(): string | null {
  const path = returnTo;
  returnTo = null;
  return path;
}
