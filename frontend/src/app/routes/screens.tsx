export function ForbiddenPage() {
  return (
    <div className="wrap" style={{ padding: "80px 0" }}>
      <span className="eyebrow">403</span>
      <h1 style={{ fontFamily: "var(--display)" }}>Нет доступа</h1>
      <p>Раздел доступен другой роли. Права проверяет сервер на каждом запросе.</p>
      <p>
        <a href="/">Вернуться на главную</a>
      </p>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="wrap" style={{ padding: "80px 0" }}>
      <span className="eyebrow">404</span>
      <h1 style={{ fontFamily: "var(--display)" }}>Страница не найдена</h1>
      <p>
        Вернитесь на <a href="/">главную</a>.
      </p>
    </div>
  );
}

export function RoutePending() {
  return (
    <div className="wrap" role="status" style={{ padding: "80px 0" }}>
      Загрузка…
    </div>
  );
}
