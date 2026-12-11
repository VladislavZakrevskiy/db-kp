import { specialties } from "./content";

export function Specialties() {
  return (
    <section
      className="landing-wrap landing-section landing-specialties"
      id="specialties"
      aria-labelledby="specialties-title"
    >
      <div className="landing-section-head landing-section-head--wide">
        <div>
          <span className="landing-eyebrow">Специальности</span>
          <h2 id="specialties-title">С чем идти к врачу</h2>
        </div>
        <p>
          Найдите свою жалобу — рядом специальность. Не нашли? Скажите, что
          беспокоит, и регистратор подберёт врача.
        </p>
      </div>

      <ol className="landing-specialties-list">
        {specialties.map((item, index) => (
          <li key={item.name}>
            <span className="landing-specialty-index" aria-hidden="true">
              {String(index + 1).padStart(2, "0")}
            </span>
            <div>
              <h3>{item.name}</h3>
              <p>{item.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
