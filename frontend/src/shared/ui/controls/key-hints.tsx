export function KeyHints({ items }: { items: { keys: string; label: string }[] }) {
  return (
    <dl className="keyhints" aria-label="Горячие клавиши">
      {items.map((item, index) => (
        <div key={`${item.keys}-${index}`}>
          <dt>
            <kbd>{item.keys}</kbd>
          </dt>
          <dd>{item.label}</dd>
        </div>
      ))}
    </dl>
  );
}
