import { specialties } from "./content";

export function Specialties() {
  return (
    <section
      className="wrap section"
      id="specialties"
      aria-labelledby="specialties-title"
    >
      <div className="section-head">
        <div>
          <span className="eyebrow">Специальности</span>
          <h2 id="specialties-title">С чем идти к врачу</h2>
        </div>
        <p>
          Найдите свою жалобу — рядом специальность. Не нашли? Скажите, что
          беспокоит, и регистратор подберёт врача.
        </p>
      </div>

      <ul className="tiles">
        {specialties.map((item) => (
          <li className="tile" key={item.name}>
            <span className="tile-icon" aria-hidden="true">
              {item.icon}
            </span>
            <div>
              <h3>{item.name}</h3>
              <p>{item.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
