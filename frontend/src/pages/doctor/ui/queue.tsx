import { Button, Select } from "@gravity-ui/uikit";
import { useEffect, useState, type ReactNode } from "react";

import type { Appointment } from "../../../entities/appointment";
import { useLiveList, useLiveRead } from "../../../shared/lib/live";
import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { fmt } from "../../../shared/lib";
import { Facts, History, Notice, Pages, TableSkeleton } from "../../../shared/ui";
import { ListSkeleton } from "./loading";
import { patientName } from "./day";

export function Chart({
  patient,
  revision,
  close,
}: {
  patient: string;
  revision: number;
  close: () => void;
}) {
  const r = useLiveRead(patient, (s) => api.chart(patient, s), revision);
  useEffect(() => {
    window.addEventListener("focus", r.reload);
    return () => window.removeEventListener("focus", r.reload);
  }, [r.reload]);

  return (
    <section className="dr-chart" aria-label="Полная медицинская карта">
      <div className="dr-row">
        <h2>Полная медицинская карта</h2>
        <Button onClick={close}>Закрыть карту</Button>
      </div>
      <Button view="flat" onClick={r.reload}>
        Проверить доступ и перечитать карту
      </Button>
      <Notice error={r.error} />
      {r.loading && <TableSkeleton rows={8} cols={2} />}
      {r.data && (
        <>
          {r.data.patient && <Facts value={r.data.patient} />}
          <History title="Приёмы" items={r.data.encounters ?? []} />
          <History title="Протоколы" items={r.data.records ?? []} />
          <History title="Назначения" items={r.data.prescriptions ?? []} />
          <History title="Направления" items={r.data.referrals ?? []} />
          <History title="Результаты" items={r.data.results ?? []} />
          <History title="Заключения" items={r.data.reviews ?? []} />
        </>
      )}
    </section>
  );
}

type QueueProps = {
  doctor: string;
  revision: number;
  appointments: Appointment[];
  appointmentsLoading: boolean;
  encounters: {
    items: MisApiTypes.components["schemas"]["v1Encounter"][];
    total?: number;
    error?: string;
    loading: boolean;
    page: number;
    hasNext: boolean;
    next: () => void;
    prev: () => void;
  };
  selected?: string;
  onSaved: () => void;
  onOpenReferral: (name: string, preferred?: string) => void;
  onOpenEncounter: (name: string) => void;
  children: ReactNode;
};

function count(value?: number) {
  return value === undefined ? "" : ` · ${value}`;
}

export function Queue({
  doctor,
  revision,
  appointments,
  appointmentsLoading,
  encounters,
  selected,
  onSaved,
  onOpenReferral,
  onOpenEncounter,
  children,
}: QueueProps) {
  const [view, setView] = useState("day");
  const queue = useLiveList({ load: api.resultQueue, query: {}, revision });
  const referrals = useLiveList({
    load: api.referrals,
    query: { responsibleDoctor: doctor },
    revision,
  });
  const options = [
    { value: "day", content: "Мои записи" },
    { value: "work", content: `Приёмы и передача${count(encounters.total)}` },
    { value: "queue", content: `На рассмотрении${count(queue.total)}` },
    { value: "refs", content: `Направления${count(referrals.total)}` },
    { value: "history", content: "Прежние протоколы и заключения" },
  ];
  const list = view === "queue" ? queue : view === "work" ? encounters : referrals;
  const loading =
    list.loading ||
    (view === "work" && appointmentsLoading) ||
    (view === "queue" && referrals.loading);
  return (
    <>
      <div className="dr-row">
        <Select
          size="l"
          width="max"
          aria-label="Рабочий список"
          options={options}
          value={[view]}
          onUpdate={([v]) => setView(v ?? "day")}
        />
        <Button size="l" onClick={onSaved} aria-label="Обновить рабочее место">
          Обновить
        </Button>
      </div>
      <div hidden={view !== "day"}>{children}</div>
      {view === "history" ? (
        <AuthorHistory revision={revision} />
      ) : (
        view !== "day" && (
          <section
            aria-label={
              view === "queue"
                ? "Очередь рассмотрения"
                : view === "work"
                  ? "Мои приёмы и переданная работа"
                  : "Все мои направления"
            }
          >
            <Notice error={list.error} />
            {loading && !list.error && <ListSkeleton />}
            {!list.error && !loading && !list.items.length && (
              <p>
                {view === "queue"
                  ? "Нет результатов, ожидающих рассмотрения"
                  : view === "work"
                    ? "Приёмов нет"
                    : "Направлений нет"}
              </p>
            )}
            <ul className="dr-list" hidden={loading}>
              {view === "work" &&
                encounters.items.map((e) => {
                  const slot = appointments.find((a) => a.name === e.appointment);
                  return (
                    <li key={e.name} aria-current={selected === e.name || undefined}>
                      <strong>{slot ? patientName(slot) : `Приём ${fmt(e.openedAt)}`}</strong>
                      <span>
                        {slot && `${fmt(e.openedAt)} · `}
                        {e.closedAt ? "Закрыт" : "Открыт"}
                      </span>
                      <Button
                        disabled={!e.name}
                        aria-label={`Открыть приём, начатый ${fmt(e.openedAt)}`}
                        onClick={() => e.name && onOpenEncounter(e.name)}
                      >
                        Открыть приём
                      </Button>
                    </li>
                  );
                })}
              {view === "queue" &&
                queue.items.map((r) => {
                  const ref = referrals.items.find((item) => item.name === r.referral);
                  return (
                    <li key={r.name}>
                      <strong>{ref?.study || r.source || "Исследование не указано"}</strong>
                      <span>
                        {fmt(r.enteredAt)} · версия {r.version}
                      </span>
                      <div className="dr-actions">
                        <Button
                          disabled={!r.referral}
                          onClick={() => r.referral && onOpenReferral(r.referral, r.name)}
                        >
                          К результатам
                        </Button>
                        {ref?.encounter && (
                          <Button
                            view="flat"
                            onClick={() => ref.encounter && onOpenEncounter(ref.encounter)}
                          >
                            К приёму
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              {view === "refs" &&
                referrals.items.map((r) => (
                  <li key={r.name}>
                    <strong>{r.study}</strong>
                    <span>
                      {fmt(r.createdAt)} · {r.cancelledAt ? "Отменено" : "Действует"}
                    </span>
                    <Button disabled={!r.name} onClick={() => r.name && onOpenReferral(r.name)}>
                      Результаты и заключения
                    </Button>
                  </li>
                ))}
            </ul>
            <Pages p={list} />
          </section>
        )
      )}
    </>
  );
}

function AuthorHistory({ revision }: { revision: number }) {
  const r = useLiveList({ load: api.records, query: {}, revision });
  const v = useLiveList({ load: api.reviews, query: {}, revision });
  return (
    <section aria-label="Доступные прежние протоколы и заключения">
      <Notice error={r.error} />
      {r.loading ? <TableSkeleton cols={2} /> : <History title="Протоколы" items={r.items} />}
      <Pages p={r} />
      <Notice error={v.error} />
      {v.loading ? <TableSkeleton cols={2} /> : <History title="Заключения" items={v.items} />}
      <Pages p={v} />
    </section>
  );
}
