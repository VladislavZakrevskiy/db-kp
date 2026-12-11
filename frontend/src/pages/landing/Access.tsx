import { access } from "./content";

export function Access() {
  return (
    <section className="landing-access" aria-labelledby="access-title">
      <div className="landing-wrap landing-access-inner">
        <div className="landing-access-head">
          <span className="landing-eyebrow landing-eyebrow--onbrand">Доступ</span>
          <h2 id="access-title">Карту видят только те, кто вас ведёт</h2>
          <p>
            Регистратор видит время и запись, но не диагноз и не текст приёма.
            Администратор карту не открывает. Каждый доступ записывается: кто,
            когда и зачем открыл историю.
          </p>
        </div>

        <ol className="landing-access-list">
          {access.map((ground) => (
            <li key={ground.index}>
              <span className="landing-access-index" aria-hidden="true">
                {ground.index}
              </span>
              <div>
                <h3>{ground.title}</h3>
                <p>{ground.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
