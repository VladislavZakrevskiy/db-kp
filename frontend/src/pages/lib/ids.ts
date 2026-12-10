export function fullResourceName(
  kind: string,
  value?: string | null,
): string | undefined {
  if (!value) return undefined;
  return value.includes("/") ? value : `${kind}/${value}`;
}

export function shortResourceId(
  kind: string,
  value?: string | null,
): string | undefined {
  if (!value) return undefined;
  return value.startsWith(`${kind}/`) ? value.slice(kind.length + 1) : value;
}
