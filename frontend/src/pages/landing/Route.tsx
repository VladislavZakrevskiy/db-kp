import { Button } from "@gravity-ui/uikit";

import { clinic, route } from "./content";

export function Route() {
  return (
    <section
      className="landing-wrap landing-section landing-route"
      id="how"
      aria-labelledby="how-title"
    >
      <div className="landing-section-head">
        <div>
          <span className="landing-eyebrow">Маршрут звонка</span>
          <h2 id="how-title">Один звонок — один маршрут</h2>
        </div>
        <p>
          Онлайн-формы нет специально: регистратор проверяет расписание при вас
          и не обещает занятое время.
        </p>
      </div>

      <ol className="landing-route-list">
        {route.map((stop) => (
          <li key={stop.index} className="landing-route-stop">
            <span className="landing-route-index" aria-hidden="true">
              {stop.index}
            </span>
            <div>
              <h3>{stop.title}</h3>
              <p>{stop.text}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="landing-route-call">
        <p>
          Если сомневаетесь, к какому врачу идти, — так и скажите. Регистратор
          подберёт специальность по вашему описанию.
        </p>
        <Button view="outlined" size="l" href={clinic.tel}>
          {clinic.phone}
        </Button>
      </div>
    </section>
  );
}
