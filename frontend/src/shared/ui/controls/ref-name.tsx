export function RefName({ name }: { name?: string }) {
  return name ? <code>{name}</code> : <>—</>;
}
