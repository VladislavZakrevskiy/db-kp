import { Button } from "@gravity-ui/uikit";
import { useEffect, useState } from "react";

import { Results, useLiveList, useLiveRead } from "../../../features";
import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { fmt } from "../../../shared/lib";
import {
  Btn,
  Empty,
  Facts,
  History,
  Notice,
  Pages,
  Panel,
  Table,
  TableSkeleton,
} from "../../../shared/ui";
import { useNarrow } from "./day";

type QueueResult = MisApiTypes.components["schemas"]["v1Result"];

function Chart({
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
    <Panel title="Полная медицинская карта">
      <div className="bar">
        <Btn onClick={r.reload}>Проверить доступ и перечитать карту</Btn>
        <Btn onClick={close}>Закрыть карту</Btn>
      </div>
      <Notice {...r} />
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
    </Panel>
  );
}

export type QueueProps = {
  doctor: string;
  referral?: string;
  preferred?: string;
  patient?: string;
  revision: number;
  onSaved: () => void;
  onOpenReferral: (name: string, preferred?: string) => void;
  onOpenEncounter: (name: string) => void;
  onClosePatient: () => void;
};

export function Queue({
  doctor,
  referral,
  preferred,
  patient,
  revision,
  onSaved,
  onOpenReferral,
  onOpenEncounter,
  onClosePatient,
}: QueueProps) {
  const narrow = useNarrow();
  const queue = useLiveList({ load: api.resultQueue, query: {}, revision });
  const referrals = useLiveList({
    load: api.referrals,
    query: { responsibleDoctor: doctor },
    revision,
  });

  const referralOf = (r: QueueResult) =>
    referrals.items.find((ref) => ref.name === r.referral);
  const studyOf = (r: QueueResult) => referralOf(r)?.study ?? "";
  const queueAction = (r: QueueResult) => {
    const referral = referralOf(r);

    return (
      <div className="doctor-actions">
        {referral?.encounter ? (
          <Button
            size="s"
            view="outlined"
            aria-label={`Открыть приём по результату версии ${r.version}: строка не готова к рассмотрению`}
            onClick={() => onOpenEncounter(referral.encounter ?? "")}
          >
            К приёму
          </Button>
        ) : referral ? (
          <Button
            size="s"
            view="outlined"
            aria-label={`Открыть результаты по исследованию ${referral.study ?? ""}`}
            onClick={() => {
              if (referral.name) onOpenReferral(referral.name, r.name);
            }}
          >
            К результатам
          </Button>
        ) : (
          <span className="hint">Не готова к рассмотрению</span>
        )}
      </div>
    );
  };
  const referralAction = (r: (typeof referrals.items)[number]) => (
    <div className="doctor-actions">
      <Button
        size="s"
        view="outlined"
        aria-label={`Результаты и заключения по исследованию ${r.study}`}
        onClick={() => {
          if (r.name) onOpenReferral(r.name);
        }}
      >
        Результаты и заключения
      </Button>
    </div>
  );

  return (
    <>
      <Panel kicker="02 · Исследования" title="Очередь рассмотрения">
        <Btn onClick={queue.reload}>Обновить очередь</Btn>
        <Notice error={queue.error} />
        {!narrow && (
          <Table
            cols={[
              "Пациент",
              "Исследование",
              "Версия результата",
              "Время ввода (МСК)",
              "Действие",
            ]}
            rows={(queue.items as QueueResult[]).map((r) => [
              "Пациент не указан",
              studyOf(r) || "Исследование не указано",
              r.version,
              fmt(r.enteredAt),
              queueAction(r),
            ])}
            loading={queue.loading}
            error={queue.error}
            empty="Нет результатов, ожидающих рассмотрения"
            emptyAction={{ label: "Обновить очередь", onClick: queue.reload }}
          />
        )}
        {narrow && queue.items.length === 0 && queue.loading && (
          <TableSkeleton cols={5} />
        )}
        {narrow && queue.items.length === 0 && !queue.loading && (
          <Empty
            title="Нет результатов, ожидающих рассмотрения"
            action={{ label: "Обновить очередь", onClick: queue.reload }}
          />
        )}
        {narrow && queue.items.length > 0 && (
          <ul className="queue-cards">
            {(queue.items as QueueResult[]).map((r) => (
              <li
                className="doctor-card"
                key={r.name ?? `${r.referral}:${r.version}`}
              >
                <div className="doctor-card-head">
                  <span className="doctor-card-time">Пациент не указан</span>
                  <span className="doctor-card-source">
                    Версия {r.version}
                  </span>
                </div>
                <p className="doctor-card-patient">
                  {studyOf(r) || "Исследование не указано"} · {fmt(r.enteredAt)}
                </p>
                {queueAction(r)}
              </li>
            ))}
          </ul>
        )}
        <Pages p={queue} />
      </Panel>

      <Panel kicker="03 · Направления" title="Все мои направления">
        <Notice error={referrals.error} />
        {!narrow && (
          <Table
            cols={["Исследование", "Состояние", "Действие"]}
            rows={referrals.items.map((r) => [
              r.study,
              r.cancelledAt ? "Отменено" : "Действует",
              referralAction(r),
            ])}
            loading={referrals.loading}
            error={referrals.error}
            empty="Направлений нет"
            emptyAction={{
              label: "Обновить направления",
              onClick: referrals.reload,
            }}
          />
        )}
        {narrow && referrals.items.length === 0 && referrals.loading && (
          <TableSkeleton cols={3} />
        )}
        {narrow && referrals.items.length === 0 && !referrals.loading && (
          <Empty
            title="Направлений нет"
            action={{ label: "Обновить направления", onClick: referrals.reload }}
          />
        )}
        {narrow && referrals.items.length > 0 && (
          <ul className="queue-cards">
            {referrals.items.map((r) => (
              <li className="doctor-card" key={r.name ?? r.study}>
                <div className="doctor-card-head">
                  <span className="doctor-card-time">
                    {r.study ?? "Исследование"}
                  </span>
                  <span className="doctor-card-source">
                    {r.cancelledAt ? "Отменено" : "Действует"}
                  </span>
                </div>
                {referralAction(r)}
              </li>
            ))}
          </ul>
        )}
        <Pages p={referrals} />
      </Panel>
      {referral && (
        <Results
          key={`${referral}:${preferred}`}
          name={referral}
          preferred={preferred}
          doctor={doctor}
          revision={revision}
          onSaved={onSaved}
        />
      )}

      <Panel kicker="04 · История" title="Доступ к карте пациента">
        <p>
          Полная карта открывается только из записи или приёма и только при
          действующем основании доступа. Вводить идентификатор вручную не нужно.
        </p>
      </Panel>
      {patient && <Chart patient={patient} revision={revision} close={onClosePatient} />}
      <AuthorHistory revision={revision} />
    </>
  );
}

function AuthorHistory({ revision }: { revision: number }) {
  const [open, setOpen] = useState(false);
  const r = useLiveList({
      load: api.records,
      query: open ? {} : null,
      revision,
    }),
    v = useLiveList({
      load: api.reviews,
      query: open ? {} : null,
      revision,
    });

  return (
    <details className="panel" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Доступные прежние протоколы и заключения</summary>
      <Notice {...r} />
      <History title="Протоколы" items={r.items} />
      <Pages p={r} />
      <Notice {...v} />
      <History title="Заключения" items={v.items} />
      <Pages p={v} />
    </details>
  );
}
