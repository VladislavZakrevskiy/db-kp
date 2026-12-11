import { clinic, visit } from "./content";

export function Visit() {
  return (
    <section
      className="landing-wrap landing-section landing-visit"
      aria-labelledby="visit-title"
    >
      <div className="landing-section-head">
        <div>
          <span className="landing-eyebrow">Приём</span>
          <h2 id="visit-title">Что происходит на приёме</h2>
        </div>
        <p>
          Без сюрпризов: вы знаете, что взять, сколько ждать и что будет после
          осмотра.
        </p>
      </div>

      <div className="landing-visit-grid">
        <ol className="landing-visit-list">
          {visit.map((item) => (
            <li key={item.index}>
              <span className="landing-visit-index" aria-hidden="true">
                {item.index}
              </span>
              <div>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </div>
            </li>
          ))}
        </ol>

        <aside className="landing-visit-aside" aria-label="Что взять с собой">
          <h3>Что взять с собой</h3>
          <ul>
            <li>Паспорт.</li>
            <li>Направления, выписки и результаты анализов — если есть.</li>
            <li>Список лекарств, которые принимаете постоянно.</li>
          </ul>
          <p className="landing-visit-note">
            Опоздали? Позвоните в регистратуру: {clinic.phone}. Если время ещё
            занято, вам предложат другой интервал.
          </p>
        </aside>
      </div>
    </section>
  );
}
