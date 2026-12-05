export function Meta({
  page,
  pageSize,
  hasNext,
  total,
}: {
  page: number;
  pageSize: number;
  hasNext: boolean;
  total?: number;
}) {
  const known = typeof total === "number" && Number.isFinite(total);
  const fallback = `Страница ${page} · ${pageSize} на странице`;
  let text: string;

  if (known && total === 0) {
    text = "Нет записей";
  } else if (known) {
    const start = Math.max(1, Math.min((page - 1) * pageSize + 1, total));
    const end = Math.min(page * pageSize, total);
    text = start > end ? fallback : `${start}–${end} из ${total}`;
  } else {
    text = fallback;
    if (hasNext) text += " · есть следующая";
  }

  return <span className="hint">{text}</span>;
}
