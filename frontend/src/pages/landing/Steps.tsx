const steps = [
  {
    title: "Звонок",
    text: "Скажите, что беспокоит и когда вам удобно. Регистратор уточнит вопрос и предложит специальность.",
  },
  {
    title: "Подтверждение",
    text: "Вам называют врача, дату и время. С этого момента интервал закреплён за вами.",
  },
  {
    title: "Визит",
    text: "Приходите к назначенному времени с документом. Планы изменились — позвоните заранее: выберете новое время, старое освободится.",
  },
];

export function Steps() {
  return (
    <section className="wrap section" id="how" aria-labelledby="how-title">
      <div className="section-head">
        <div>
          <span className="eyebrow">Путь пациента</span>
          <h2 id="how-title">Один звонок — и время за вами</h2>
        </div>
        <p>
          Формы на сайте нет специально: регистратор проверяет расписание врача
          при вас и не обещает занятое время.
        </p>
      </div>

      <div className="steps">
        {steps.map((step, index) => (
          <article className="step" key={step.title}>
            <span className="index">{String(index + 1).padStart(2, "0")}</span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </article>
        ))}
      </div>

      <aside className="steps-note">
        <strong>Перенос — это не вторая запись</strong>
        <p>
          Прежний интервал освобождается, новый занимается. Поэтому одно время
          не держится за двумя пациентами, а ваша история не теряется.
        </p>
      </aside>
    </section>
  );
}
