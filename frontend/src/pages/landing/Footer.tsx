import { Link } from "@gravity-ui/uikit";

import { Brand } from "./Brand";
import { clinic } from "./content";

function staffLoginUrl(): string {
  const host = window.location.hostname;
  return host === "landing.db-kp.ru" ? "https://db-kp.ru/login" : "/login";
}

export function Footer() {
  return (
    <footer className="landing-foot">
      <div className="landing-wrap landing-foot-grid">
        <div className="landing-foot-brand">
          <a className="landing-brand" href="/">
            <Brand />
          </a>
          <p>
            Амбулаторная клиника. Приём по предварительной записи, запись — по
            телефону.
          </p>
        </div>

        <nav className="landing-foot-nav" aria-label="Разделы страницы">
          <strong>Разделы</strong>
          <Link href="#specialties">Специальности</Link>
          <Link href="#how">Как записаться</Link>
          <Link href="#doctors">Кто вас встретит</Link>
          <Link href="#faq">Вопросы</Link>
          <Link href="/about">О клинике</Link>
        </nav>

        <div className="landing-foot-contact">
          <strong>Контакты</strong>
          <Link href={clinic.tel}>{clinic.phone}</Link>
          <span>{clinic.address}</span>
          <span>{clinic.hours}</span>
          <Link href={staffLoginUrl()} view="secondary">
            Вход для сотрудников
          </Link>
        </div>
      </div>

      <div className="landing-wrap landing-foot-legal">
        <span>
          © 2026 «РИТМ». Информация на сайте справочная и не заменяет
          консультацию врача.
        </span>
        <span>Медицинские данные здесь не вводите: сайт их не запрашивает.</span>
      </div>
    </footer>
  );
}
