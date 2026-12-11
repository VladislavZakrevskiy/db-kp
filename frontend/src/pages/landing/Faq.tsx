import { Button, Disclosure } from "@gravity-ui/uikit";

import { clinic, faq } from "./content";

export function Faq() {
  return (
    <section
      className="landing-wrap landing-section landing-faq"
      id="faq"
      aria-labelledby="faq-title"
    >
      <div className="landing-section-head">
        <div>
          <span className="landing-eyebrow">Вопросы</span>
          <h2 id="faq-title">До первого звонка</h2>
        </div>
        <p>
          Шесть ответов о записи, приёме и доступе к карте. Если вашего вопроса
          нет — позвоните, ответим.
        </p>
      </div>

      <div className="landing-faq-list">
        {faq.map((item, index) => (
          <Disclosure
            className="landing-faq-item"
            key={item.question}
            size="l"
            defaultExpanded={index === 0}
            summary={item.question}
          >
            <p>{item.answer}</p>
          </Disclosure>
        ))}
      </div>

      <div className="landing-faq-call">
        <p>Не нашли ответ? Регистратура работает ежедневно, {clinic.hours}.</p>
        <Button view="outlined" size="m" href={clinic.tel}>
          {clinic.phone}
        </Button>
      </div>
    </section>
  );
}
