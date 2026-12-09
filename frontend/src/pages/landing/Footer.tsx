import { Brand } from "./Brand";
import { clinic } from "./content";

function staffLoginUrl(): string {
  const host = window.location.hostname;
  return host === "landing.db-kp.ru" ? "https://db-kp.ru/login" : "/login";
}

export function Footer() {
  return (
    <footer className="landing-foot wrap">
      <div>
        <a className="landing-brand" href="/">
          <Brand />
        </a>
        <p className="landing-foot-note">
          Амбулаторная клиника. Приём по предварительной записи, запись — по
          телефону {clinic.phone}.
        </p>
      </div>

      <nav className="landing-foot-nav" aria-label="Разделы страницы">
        <strong>Разделы</strong>
        <a href="#specialties">Специальности</a>
        <a href="#how">Как записаться</a>
        <a href="#doctors">Врачи</a>
        <a href="#faq">Вопросы</a>
      </nav>

      <div>
        <strong>Сотрудникам</strong>
        <a href={staffLoginUrl()}>Вход для сотрудников</a>
        <span className="landing-foot-hint">
          Логин и пароль выдаёт администратор клиники. Пациенту входить не
          нужно: запись — по телефону.
        </span>
        <span className="landing-foot-clinic">
          {clinic.address} · {clinic.hours}
        </span>
      </div>

      <p className="landing-foot-legal">
        © 2026 «РИТМ». Информация на сайте справочная и не заменяет консультацию
        врача. Медицинские данные здесь не вводите: сайт их не запрашивает.
      </p>
    </footer>
  );
}
