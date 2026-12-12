import { Button, Skeleton } from "@gravity-ui/uikit";
import { useEffect, useState } from "react";

import type { MyAppointment } from "./api";
import { useRecipient } from "./family";
import { RecipientScope, useVisits } from "./VisitData";
import { VisitDetail } from "./VisitDetail";
import {
  momentLabel,
  Releases,
  statusLabel,
  updated,
  VisitHeading,
  VisitIssue,
} from "./VisitPresentation";
import styles from "./Visits.module.css";

export type VisitsProps = {
  token: string;
  mode: "home" | "visits" | "detail";
  name?: string;
  onVisit: (name: string) => void;
  onBook: (doctor?: string, appointment?: MyAppointment) => void;
};

const filters = ["Предстоящие", "Прошедшие", "Отменённые"] as const;
type Filter = (typeof filters)[number];

function group(visit: MyAppointment, now: number): Filter {
  if (visit.status === "CANCELLED") return "Отменённые";
  if (
    visit.status === "IN_PROGRESS" ||
    (visit.status === "BOOKED" && Date.parse(visit.startsAt ?? "") > now)
  )
    return "Предстоящие";
  return "Прошедшие";
}

export function Visits(props: VisitsProps) {
  return (
    <RecipientScope token={props.token}>
      <SessionVisits {...props} />
    </RecipientScope>
  );
}

function SessionVisits(props: VisitsProps) {
  const { mode, name, token, onBook } = props;
  const [filter, setFilter] = useState<Filter>("Предстоящие");
  const [selected, setSelected] = useState<string>();
  const [revision, setRevision] = useState(0);
  function refresh() {
    setRevision((value) => value + 1);
  }
  if (mode === "detail") {
    return (
      <div className={styles.page}>
        {name ? (
          <VisitDetail
            key={name}
            token={token}
            name={name}
            onBook={onBook}
            revision={revision}
            refresh={refresh}
          />
        ) : (
          <VisitIssue error="Запись не найдена." />
        )}
      </div>
    );
  }
  return (
    <VisitList
      {...props}
      filter={filter}
      selected={selected}
      select={setSelected}
      changeFilter={(next) => {
        setFilter(next);
        setSelected(undefined);
      }}
      revision={revision}
      refresh={refresh}
    />
  );
}

function VisitList({
  token,
  mode,
  onBook,
  onVisit,
  filter,
  changeFilter,
  selected,
  select,
  revision,
  refresh,
}: VisitsProps & {
  filter: Filter;
  changeFilter: (filter: Filter) => void;
  selected?: string;
  select: (name: string) => void;
  revision: number;
  refresh: () => void;
}) {
  const { data, checked, error, reload } = useVisits(token, revision);
  const { book, manage, medical, label } = useRecipient();
  const medicalOnly = medical && !book && !manage;
  const home = mode === "home";
  const items = data ?? [];
  const [narrow, setNarrow] = useState(
    () => window.matchMedia?.("(max-width: 52rem)").matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 52rem)");
    if (!media) return;
    function resize() {
      setNarrow(media.matches);
    }
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);
  const groups: Record<Filter, MyAppointment[]> = {
    Предстоящие: [],
    Прошедшие: [],
    Отменённые: [],
  };
  for (const item of items) groups[group(item, checked ?? 0)].push(item);
  const current = medicalOnly ? "Прошедшие" : home ? "Предстоящие" : filter;
  const visible = groups[current];
  const order = current === "Предстоящие" ? 1 : -1;
  visible.sort((a, b) => order * (Date.parse(a.startsAt ?? "") - Date.parse(b.startsAt ?? "")));
  const first = visible[0];
  const picked = visible.find((visit) => visit.name === selected) ?? first;
  const changes =
    home && !medicalOnly
      ? items
          .map((visit) => ({ visit, time: updated(visit) }))
          .filter(({ time }) => time > 0)
          .sort((a, b) => b.time - a.time)
      : [];
  const [limit, setLimit] = useState(5);

  return (
    <div className={styles.page}>
      <div className={styles.row}>
        <h1>{medicalOnly ? "Материалы визитов" : home ? "Ближайшая запись" : "Мои записи"}</h1>
        {book && (!home || first) && (
          <Button size="xl" view="action" onClick={() => onBook()}>
            Записаться
          </Button>
        )}
      </div>
      <p className={styles.meta}>Пациент: {label}</p>
      {error && <VisitIssue error={error} checked={checked} reload={reload} />}
      {!data && !error && (
        <div role="status" aria-label="Загружаем записи" className={styles.loading}>
          <Skeleton className={styles.skeletonTitle} />
          <Skeleton className={styles.skeletonText} />
          <Skeleton className={styles.skeletonBlock} />
        </div>
      )}
      {data && home && (
        <>
          {!medicalOnly && (
            <section className={styles.next}>
              {first ? (
                <>
                  <VisitHeading visit={first} now={checked ?? 0} />
                  <Button
                    size="xl"
                    view="outlined-action"
                    onClick={() => first.name && onVisit(first.name)}
                  >
                    Открыть запись
                  </Button>
                </>
              ) : (
                <>
                  <p>Предстоящих записей нет</p>
                  {book && (
                    <Button size="xl" view="action" onClick={() => onBook()}>
                      Выбрать врача
                    </Button>
                  )}
                </>
              )}
            </section>
          )}
          {medicalOnly && !items.some((item) => item.summary) && (
            <p>Выданных материалов пока нет.</p>
          )}
          {medical && <Releases visits={items} onVisit={onVisit} />}
          {changes.length > 0 && (
            <section className={styles.block}>
              <h2>Что изменилось</h2>
              <ul className={styles.list}>
                {changes.slice(0, limit).map(({ visit, time }) => (
                  <li key={visit.name}>
                    <button
                      className={styles.entry}
                      type="button"
                      onClick={() => visit.name && onVisit(visit.name)}
                    >
                      <span className={styles.meta}>
                        {momentLabel(time)} МСК · {statusLabel(visit, checked ?? 0)}
                      </span>
                      <strong>
                        {visit.doctorFullName} · {momentLabel(visit.startsAt)}
                      </strong>
                      <span>
                        {visit.summary?.studies?.some((s) => s.status === "CORRECTION")
                          ? "Исправление на проверке"
                          : visit.summary
                            ? "Открыть материалы визита"
                            : "Открыть запись"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {changes.length > limit && (
                <Button onClick={() => setLimit(limit + 5)}>Показать ещё</Button>
              )}
            </section>
          )}
        </>
      )}
      {data && !home && (
        <>
          {!medicalOnly && (
            <div className={styles.filters} role="group" aria-label="Период и состояние записи">
              {filters.map((label) => (
                <Button
                  key={label}
                  size="l"
                  view={filter === label ? "outlined-action" : "flat"}
                  selected={filter === label}
                  onClick={() => changeFilter(label)}
                >
                  {label} · {groups[label].length}
                </Button>
              ))}
            </div>
          )}
          {!first ? (
            <p>
              {medicalOnly
                ? "Выданных материалов пока нет."
                : filter === "Предстоящие"
                  ? "Предстоящих записей нет"
                  : filter === "Прошедшие"
                    ? "Прошедших записей нет"
                    : "Отменённых записей нет"}
            </p>
          ) : (
            <div className={styles.split}>
              <ul className={styles.list}>
                {visible.map((visit) => (
                  <li key={visit.name}>
                    <button
                      type="button"
                      className={styles.entry}
                      aria-current={(!narrow && picked === visit) || undefined}
                      onClick={() => {
                        if (!visit.name) return;
                        select(visit.name);
                        if (narrow) onVisit(visit.name);
                      }}
                    >
                      <strong>{momentLabel(visit.startsAt)}</strong>
                      <span>
                        {visit.specialty} · {visit.doctorFullName}
                      </span>
                      {visit.service?.displayName && <span>{visit.service.displayName}</span>}
                      {!medicalOnly && (
                        <span className={styles.meta}>{statusLabel(visit, checked ?? 0)}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {!narrow && picked?.name && !error && (
                <div className={styles.preview}>
                  <VisitDetail
                    key={picked.name}
                    name={picked.name}
                    token={token}
                    onBook={onBook}
                    revision={revision}
                    refresh={refresh}
                    onVisit={onVisit}
                    onCancelled={() => {
                      changeFilter("Отменённые");
                      if (picked.name) select(picked.name);
                    }}
                  />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
