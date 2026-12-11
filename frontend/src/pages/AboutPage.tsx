import { Disclosure } from "@gravity-ui/uikit";
import { Link } from "@tanstack/react-router";
import { faq, features, steps } from "./about-content";

const grounds = [
  {
    title: "Сегодняшняя запись к этому врачу",
    text: "Карта открывается на время приёма и закрывается вместе с ним.",
  },
  {
    title: "Открытый приём под ответственностью врача",
    text: "Пока приём не закрыт, протокол и назначения остаются у ведущего врача.",
  },
  {
    title: "Действующее направление с нерассмотренным результатом",
    text: "Результат виден автору направления до следующего визита.",
  },
];

export function AboutPage() {
  return (
    <main className="shell-main">
      <nav aria-label="Навигация">
        <Link to="/">На главную</Link>
      </nav>

      <section className="panel">
        <span className="eyebrow">Клиника «Ритм»</span>
        <h1 className="t-display-1">О стенде</h1>
        <p className="t-lede">
          «Амбулатория» — учебная медицинская информационная система
          амбулаторного приёма: расписание, запись, медицинская карта и
          аналитика в одном контуре. Стенд не является медицинским изделием и не
          предназначен для реальных пациентов.
        </p>
      </section>

      <section className="panel">
        <h2>Что такое МИС «Амбулатория»</h2>
        <div className="grid">
          {features.map((feature) => (
            <article key={feature.title}>
              <h3>{feature.title}</h3>
              <p className="t-body">{feature.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Контур данных</h2>
        <p className="t-body">
          Данные идут одним путём: регистратура бронирует интервал, врач
          открывает приём, карта растёт версиями, публикация витрин фиксирует
          снимок с датой.
        </p>
        <div className="grid">
          {steps.map((step) => (
            <article key={step.title}>
              <h3>{step.title}</h3>
              <p className="t-body">{step.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Что доступно без входа</h2>
        <p className="t-body">
          На главной странице можно выбрать дату и врача, посмотреть смены
          и свободное время на сегодня и семь дней вперёд по Москве. Данные
          пациентов не публикуются. Просмотр не резервирует время — запись
          подтверждает регистратор по телефону.
        </p>
      </section>

      <section className="panel">
        <h2>Три основания доступа</h2>
        <p className="t-body">
          Сервер проверяет основание на каждом запросе: роль в интерфейсе — не
          пропуск.
        </p>
        <div className="grid">
          {grounds.map((ground) => (
            <article key={ground.title}>
              <h3>{ground.title}</h3>
              <p className="t-body">{ground.text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Вопросы сотрудника</h2>
        {faq.map((item) => (
          <Disclosure key={item.q} size="l" summary={item.q}>
            <p className="t-body">{item.a}</p>
          </Disclosure>
        ))}
      </section>

      <section className="panel">
        <h2>Вход</h2>
        <p className="t-body">
          Сотрудник клиники входит со своей ролью: регистратор, врач или
          администратор. <Link to="/login">Вход для сотрудников</Link>.
        </p>
      </section>
    </main>
  );
}
