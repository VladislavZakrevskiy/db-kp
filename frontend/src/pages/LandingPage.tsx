import "@fontsource/literata/500.css";
import { ArrowUpRight, Plus } from "@gravity-ui/icons";
import { Icon } from "@gravity-ui/uikit";

import { RitmBrand, ThemeSwitcher } from "../shared/ui";
import { clinic, faq } from "./landing/content";
import { Directory } from "./landing/Directory";
import "./landing/directory.css";
import "./landing/landing.css";

export function LandingPage() {
  const staffLogin =
    window.location.hostname === "landing.db-kp.ru" ? "https://db-kp.ru/login" : "/login";
  return (
    <div className="landing">
      <a className="landing-skip" href="#main">
        К содержимому
      </a>
      <header className="landing-head">
        <a href="/" aria-label="Ритм — на главную">
          <RitmBrand />
        </a>
        <span className="landing-tagline">Амбулаторная клиника</span>
        <nav className="landing-actions" aria-label="Навигация">
          <a className="landing-anchor" href="#clinic">
            О клинике
          </a>
          <a className="landing-anchor" href="#visit">
            Перед приёмом
          </a>
          <a className="landing-anchor" href="#faq">
            Вопросы
          </a>
          <ThemeSwitcher />
          <a href={staffLogin} target="_blank" rel="noreferrer">
            Сотрудникам <Icon data={ArrowUpRight} aria-hidden />
          </a>
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <Directory />
        <address className="landing-address">
          <strong>{clinic.address}</strong>
          <span>{clinic.entrance}</span>
          <a href={clinic.tel}>{clinic.phone}</a>
        </address>
        <div className="landing-spread landing-story" id="clinic">
          <section aria-labelledby="rhythm-title">
            <h2 id="rhythm-title">К врачу в вашем ритме</h2>
            <p>
              До работы или после обеда? В «Ритме» вы заранее видите, у кого
              есть свободное время. Сверьтесь со своим календарём и позвоните
              нам. Мы на связи каждый день, даже в выходные.
            </p>
            <a href="#doctors">Посмотреть расписание</a>
          </section>
          <section aria-labelledby="history-title">
            <h2 id="history-title">Помним вашу историю</h2>
            <p>
              На повторном приёме не придётся начинать с нуля. Врач видит
              прошлые назначения и результаты исследований, которые вы прошли
              в «Ритме». Вместе разберём, что изменилось, как подействовало
              лечение и что делать дальше.
            </p>
          </section>
        </div>
        <div className="landing-spread landing-visit" id="visit">
          <section aria-labelledby="visit-title">
            <h2 id="visit-title">Перед приёмом</h2>
            <p>
              Возьмите паспорт. Если у вас есть направление, выписки или результаты анализов,
              возьмите их с собой.
            </p>
            <p>Для переноса или отмены записи позвоните в регистратуру.</p>
            <a href={clinic.tel}>{clinic.phone}</a>
            <div>{clinic.hours}</div>
          </section>
          <section id="faq" aria-labelledby="faq-title">
            <h2 id="faq-title">Вопросы о записи и приёме</h2>
            {faq.map(({ name, text }) => (
              <details key={name}>
                <summary>
                  {name}
                  <Icon data={Plus} size={20} aria-hidden />
                </summary>
                <p>{text}</p>
              </details>
            ))}
          </section>
        </div>
      </main>
      <footer className="landing-foot">
        <span>Информация на сайте не заменяет консультацию врача.</span>
        <a href="/about">О проекте</a>
      </footer>
    </div>
  );
}
