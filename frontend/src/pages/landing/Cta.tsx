import { clinic } from "./content";

export function Cta() {
  return (
    <section className="wrap section">
      <div className="cta">
        <div>
          <h2>Записаться по телефону</h2>
          <p>
            Скажите, что беспокоит и когда вам удобно. Регистратор подберёт
            врача, время и сразу подтвердит запись.
          </p>
        </div>
        <div className="cta-call">
          <a className="btn btn-primary" href={clinic.tel}>
            Позвонить в регистратуру
          </a>
          <span className="cta-phone">{clinic.phone}</span>
          <span className="cta-hours">{clinic.hours} — по московскому времени</span>
          <span className="cta-note">
            Линия бывает занята. Если не дозвонились, попробуйте через пару
            минут.
          </span>
          <span className="cta-note">
            Если стало резко хуже, не ждите приёма — звоните 103.
          </span>
        </div>
      </div>
    </section>
  );
}
