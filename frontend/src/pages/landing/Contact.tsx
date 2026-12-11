import { Button } from "@gravity-ui/uikit";

import { clinic } from "./content";

export function Contact() {
  return (
    <section
      className="landing-wrap landing-section landing-contact"
      aria-labelledby="contact-title"
    >
      <div className="landing-contact-copy">
        <span className="landing-eyebrow">Адрес и часы</span>
        <h2 id="contact-title">Как нас найти</h2>
        <dl className="landing-contact-facts">
          <div>
            <dt>Адрес</dt>
            <dd>{clinic.address}</dd>
          </div>
          <div>
            <dt>Часы</dt>
            <dd>{clinic.hours}</dd>
          </div>
          <div>
            <dt>Вход</dt>
            <dd>{clinic.entrance}</dd>
          </div>
        </dl>
        <p className="landing-contact-note">
          Схема ниже условная: она показывает вход и регистратуру, а не
          загруженность дорог. Если не нашли вход, позвоните — подскажем.
        </p>
        <Button view="action" size="l" href={clinic.tel}>
          Позвонить в регистратуру
        </Button>
      </div>

      <figure className="landing-contact-scheme">
        <svg
          viewBox="0 0 480 320"
          role="img"
          aria-labelledby="contact-scheme-title"
        >
          <title id="contact-scheme-title">
            Условная схема: улица, вход с первого этажа, регистратура слева
          </title>
          <path
            d="M20 250h440M90 250V90h300v160M90 170h140M300 170v80"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            opacity="0.5"
          />
          <path
            d="M90 250h40"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
          />
          <rect
            x="150"
            y="190"
            width="70"
            height="50"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <text x="28" y="242" fontSize="12" fill="currentColor">
            улица
          </text>
          <text x="102" y="242" fontSize="12" fill="currentColor">
            вход
          </text>
          <text x="158" y="184" fontSize="12" fill="currentColor">
            регистратура
          </text>
        </svg>
        <figcaption>Иллюстрация входа и регистратуры. Не карта.</figcaption>
      </figure>
    </section>
  );
}
