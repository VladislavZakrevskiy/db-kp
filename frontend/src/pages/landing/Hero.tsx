import { clinic } from "./content";

export function Hero() {
  return (
    <section className="wrap hero">
      <div className="hero-copy">
        <span className="eyebrow">{clinic.tagline}</span>
        <h1>К нужному врачу — в удобное время</h1>
        <p className="hero-lede">
          Скажите, что беспокоит, — подберём специальность, врача и свободное
          время. Запись держится за вами.
        </p>
        <div className="hero-cta">
          <a className="btn btn-primary" href={clinic.tel}>
            Позвонить в регистратуру
          </a>
          <div className="hero-call">
            <span className="hero-phone">{clinic.phone}</span>
            <span className="hero-hours">Регистратура · {clinic.hours}</span>
          </div>
        </div>
        <p className="hero-note">
          Один звонок: 2–3 минуты. Нужны только имя, телефон и примерное время.
        </p>
        <a className="hero-alt" href="#how">
          Как проходит запись
        </a>
      </div>

      <div className="board" aria-label="Пример дня приёма">
        <div className="board-top">
          <strong>Пример дня</strong>
        </div>
        <div className="board-row">
          <span className="board-time">09:00</span>
          <div>
            <b>Время занято</b>
            <small>Запись на приём</small>
          </div>
          <span className="chip-ok">Подтверждена</span>
        </div>
        <div className="board-row">
          <span className="board-time">09:30</span>
          <div>
            <b>Время по звонку</b>
            <small>Уточняет регистратура</small>
          </div>
          <span className="chip-wait">По звонку</span>
        </div>
        <div className="board-row">
          <span className="board-time">10:00</span>
          <div>
            <b>Время занято</b>
            <small>Запись на приём</small>
          </div>
          <span className="chip-ok">Подтверждена</span>
        </div>
        <p className="board-note">
          Схема, а не расписание: точное время и врача назовёт регистратура.
        </p>
      </div>
    </section>
  );
}
