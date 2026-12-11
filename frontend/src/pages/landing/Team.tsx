import { Card } from "@gravity-ui/uikit";

import { clinic, team } from "./content";

export function Team() {
  return (
    <section
      className="landing-wrap landing-section landing-team"
      id="doctors"
      aria-labelledby="doctors-title"
    >
      <div className="landing-section-head">
        <div>
          <span className="landing-eyebrow">Кто вас встретит</span>
          <h2 id="doctors-title">Три роли на одном маршруте</h2>
        </div>
        <p>
          Приём ведут врачи по специальностям. Имя врача и время назовёт
          регистратура при записи: расписания на сайте нет.
        </p>
      </div>

      <div className="landing-team-grid">
        <ol className="landing-team-list">
          {team.map((member) => (
            <li key={member.role}>
              <span className="landing-team-index" aria-hidden="true">
                {member.index}
              </span>
              <div>
                <h3>{member.role}</h3>
                <span className="landing-team-zone">{member.zone}</span>
                <p>{member.text}</p>
              </div>
            </li>
          ))}
        </ol>

        <Card view="filled" className="landing-team-card">
          <div className="landing-team-drawing" aria-hidden="true">
            <svg viewBox="0 0 320 260" role="presentation">
              <path
                d="M20 230h280M20 30h280M60 30v200M60 110h180M240 110v120M180 30v70"
                fill="none"
                stroke="currentColor"
                strokeWidth="1"
                opacity="0.4"
              />
              <rect
                x="70"
                y="120"
                width="90"
                height="110"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <rect
                x="250"
                y="120"
                width="40"
                height="110"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path
                d="M20 230h40"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <text x="30" y="222" fontSize="10" fill="currentColor">
                вход
              </text>
              <text x="80" y="115" fontSize="10" fill="currentColor">
                регистратура
              </text>
              <text x="244" y="115" fontSize="10" fill="currentColor">
                кабинет
              </text>
            </svg>
          </div>
          <p className="landing-team-caption">
            Иллюстрация зоны встречи: вход, регистратура и кабинеты на одном
            этаже. Фотографий сотрудников на сайте нет — и мы не придумываем
            лица и регалии.
          </p>
          <p className="landing-team-phone">
            Телефон регистратуры: <a href={clinic.tel}>{clinic.phone}</a>
          </p>
        </Card>
      </div>
    </section>
  );
}
