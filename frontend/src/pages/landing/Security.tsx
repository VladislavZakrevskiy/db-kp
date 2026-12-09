const grounds = [
  {
    title: "Вы записаны к врачу",
    text: "Врач открывает карту к вашей записи: видит прошлые приёмы, назначения и результаты, чтобы не спрашивать всё заново.",
  },
  {
    title: "Идёт приём",
    text: "Доступ живёт, пока идёт приём, и закрывается вместе с ним. Вернуться к вашей карте «на посмотреть» врач не может.",
  },
  {
    title: "Ждёте результат по направлению",
    text: "Врач, который выдал направление, увидит результат, когда он придёт, и даст заключение по нему — не по памяти.",
  },
];

export function Security() {
  return (
    <section
      className="wrap section"
      id="security"
      aria-labelledby="security-title"
    >
      <div className="security">
        <div>
          <span className="eyebrow">Доступ</span>
          <h2 id="security-title">Кто видит вашу карту</h2>
          <p>
            Только те, кто участвует в вашем приёме. Регистратор видит время и
            запись, но не диагноз и не текст приёма. Администратор карту не
            открывает.
          </p>
          <p className="security-log">
            Каждый доступ записывается: кто, когда и зачем открыл карту. Если
            возникнет спор, журнал покажет, что происходило.
          </p>
        </div>

        <ul>
          {grounds.map((ground, index) => (
            <li key={ground.title}>
              <span className="security-index" aria-hidden="true">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span>
                <strong>{ground.title}</strong>
                <span className="security-text">{ground.text}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
