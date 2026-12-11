import { Button, Link } from "@gravity-ui/uikit";

import { clinic, RhythmLine } from "./content";

export function Hero() {
  return (
    <section className="landing-hero landing-wrap" aria-labelledby="hero-title">
      <div className="landing-hero-copy">
        <span className="landing-eyebrow">{clinic.tagline}</span>
        <h1 id="hero-title">Приём начинается с телефонного звонка</h1>
        <p className="landing-lede">
          Скажите, что беспокоит и когда вам удобно. Регистратор подберёт
          специальность, врача и свободное время — и сразу подтвердит запись.
        </p>
        <div className="landing-hero-actions">
          <Button view="action" size="l" href={clinic.tel}>
            Позвонить {clinic.phone}
          </Button>
          <Link href="#how" view="secondary">
            Как проходит запись
          </Link>
        </div>
        <dl className="landing-facts">
          <div>
            <dt>Запись</dt>
            <dd>2–3 минуты по телефону</dd>
          </div>
          <div>
            <dt>Часы</dt>
            <dd>{clinic.hours}</dd>
          </div>
          <div>
            <dt>Адрес</dt>
            <dd>{clinic.address}</dd>
          </div>
        </dl>
      </div>

      <div className="landing-hero-aside">
        <span className="landing-hero-index" aria-hidden="true">
          01
        </span>
        <p className="landing-hero-aside-title">Один звонок — один маршрут</p>
        <RhythmLine className="landing-rhythm" />
        <figure className="landing-hero-scheme">
          <svg
            viewBox="0 0 360 240"
            role="img"
            aria-labelledby="landing-scheme-title"
          >
            <title id="landing-scheme-title">
              Схема маршрута: звонок, подбор времени, подтверждение
            </title>
            <path
              d="M30 200h300M30 40v160M120 40v160M240 40v160M30 40h300"
              fill="none"
              stroke="currentColor"
              strokeWidth="1"
              opacity="0.35"
            />
            <circle cx="60" cy="70" r="5" fill="currentColor" />
            <circle cx="150" cy="130" r="5" fill="currentColor" />
            <circle cx="270" cy="190" r="5" fill="currentColor" />
            <path
              d="M60 70c70 0 40 60 90 60s70 60 120 60"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeDasharray="4 6"
            />
            <text x="72" y="62" fontSize="11" fill="currentColor">
              звонок
            </text>
            <text x="162" y="122" fontSize="11" fill="currentColor">
              время
            </text>
            <text x="282" y="182" fontSize="11" fill="currentColor">
              запись
            </text>
          </svg>
          <figcaption>
            Схема маршрута, а не расписание: точное время назовёт регистратура.
          </figcaption>
        </figure>
        <div className="landing-hero-call">
          <span>Регистратура</span>
          <a href={clinic.tel}>{clinic.phone}</a>
          <small>{clinic.hours}</small>
        </div>
      </div>
    </section>
  );
}
