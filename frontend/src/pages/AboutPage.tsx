import { Link } from "@tanstack/react-router";

import { cabinetOrigin } from "./landing/content";

export function AboutPage() {
  return (
    <main className="shell-main">
      <nav aria-label="Навигация">
        <Link to="/">На главную</Link>
      </nav>

      <section className="panel">
        <h1 className="t-display-1">О стенде</h1>
        <p className="t-lede">
          «Ритм» — учебная система вымышленной клиники. Стенд не является медицинским изделием.
          Не вводите личные данные и сведения о здоровье реальных людей.
        </p>
      </section>

      <section className="panel">
        <h2>Как записаться</h2>
        <p className="t-body">
          На главной странице выберите врача и время на ближайшие восемь дней.
          Время указано по Москве. Просмотр не резервирует время. Подтвердите
          запись в <a href={`${cabinetOrigin}/patient`}>кабинете пациента</a> или по телефону.
        </p>
      </section>

      <section className="panel">
        <h2>Работа сотрудников</h2>
        <div className="grid">
          <article>
            <h3>Регистратор</h3>
            <p>Находит карту пациента, ведёт расписание врачей, переносит и отменяет записи.</p>
          </article>
          <article>
            <h3>Врач</h3>
            <p>Ведёт протокол приёма, выписывает назначения и проверяет результаты исследований.</p>
          </article>
          <article>
            <h3>Администратор</h3>
            <p>Управляет доступом сотрудников, передаёт приёмы и публикует данные для отчётов.</p>
          </article>
        </div>
        <a href={`${cabinetOrigin}/login`}>Вход для сотрудников</a>
      </section>

      <section className="panel">
        <h2>Когда врач видит карту пациента</h2>
        <p className="t-body">Врачу доступна полная карта, если выполняется хотя бы одно условие.</p>
        <ul>
          <li>Пациент записан к нему на сегодня.</li>
          <li>Врач отвечает за открытый приём пациента.</li>
          <li>В очереди врача есть результат исследования этого пациента, который ещё нужно проверить.</li>
        </ul>
      </section>
    </main>
  );
}
