const doctors = [
  {
    index: "01",
    title: "Врач по вашей специальности",
    text: "При записи регистратор уточнит, что вас беспокоит, и подберёт специальность. Если не знаете, к кому идти, — подскажет.",
  },
  {
    index: "02",
    title: "История остаётся у врача",
    text: "Если вы наблюдаетесь, вас стараются записать к тому же врачу: он видит прошлые приёмы и не спрашивает всё заново.",
  },
  {
    index: "03",
    title: "Если врач не сможет принять",
    text: "Вас предупредят по телефону и предложат другое время или другого врача.",
  },
];

export function Doctors() {
  return (
    <section
      className="wrap section"
      id="doctors"
      aria-labelledby="doctors-title"
    >
      <div className="section-head">
        <div>
          <span className="eyebrow">Врачи</span>
          <h2 id="doctors-title">Кто ведёт приём</h2>
        </div>
        <p>
          Приём ведут врачи по специальностям. Имя врача и время назовёт
          регистратура при записи: расписания на сайте нет, чтобы вы не приехали
          к занятому кабинету.
        </p>
      </div>

      <ul className="doctors">
        {doctors.map((doctor) => (
          <li className="doctor" key={doctor.index}>
            <span className="doctor-initials" aria-hidden="true">
              {doctor.index}
            </span>
            <div className="doctor-body">
              <strong className="doctor-name">{doctor.title}</strong>
              <span className="doctor-text">{doctor.text}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
