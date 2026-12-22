type NamedResource = { name?: string | null };

export function isNamed<T extends NamedResource>(
  value: T,
): value is T & { name: string } {
  return typeof value.name === "string" && value.name.length > 0;
}

export function isVersioned<T extends { version?: number | null }>(
  value: T,
): value is T & { version: number } {
  return typeof value.version === "number";
}
