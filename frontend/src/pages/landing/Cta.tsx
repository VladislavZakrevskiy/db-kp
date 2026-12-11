import { Button } from "@gravity-ui/uikit";

import { clinic } from "./content";

export function Cta() {
  return (
    <section className="landing-cta" aria-labelledby="cta-title">
      <div className="landing-wrap landing-cta-inner">
        <span className="landing-eyebrow landing-eyebrow--onbrand">
          Запись
        </span>
        <h2 id="cta-title">Позвоните, чтобы подобрать время</h2>
        <a className="landing-cta-phone" href={clinic.tel}>
          {clinic.phone}
        </a>
        <Button view="action" size="l" href={clinic.tel}>
          Позвонить в регистратуру
        </Button>
        <p>
          {clinic.hours}. Линия бывает занята: если не дозвонились, попробуйте
          через пару минут. Если стало резко хуже, не ждите приёма — звоните 103.
        </p>
      </div>
    </section>
  );
}
