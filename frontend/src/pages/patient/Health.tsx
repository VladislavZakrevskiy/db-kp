import { Button, Skeleton, Tab, TabList, TabProvider } from "@gravity-ui/uikit";
import { useState } from "react";

import type { Model } from "../../shared/api";
import { useRecipient } from "./family";
import styles from "./Health.module.css";
import { RecipientScope, useCourses, useVisits } from "./VisitData";
import { momentLabel, RegistryPhone, StudyStatus, VisitIssue } from "./VisitPresentation";
import visitStyles from "./Visits.module.css";

type HealthProps = {
  token: string;
  onVisit: (name: string) => void;
  onStep: (option: Model<"BookingOption">) => void;
};

type Course = Model<"Course">;
type Step = Model<"CourseStep">;

export function Health(props: HealthProps) {
  const { medical } = useRecipient();
  if (!medical) return <p>Для этого профиля нет доступа к медицинским материалам.</p>;
  return (
    <RecipientScope token={props.token}>
      <HealthTabs {...props} />
    </RecipientScope>
  );
}

export function NextStep(props: HealthProps) {
  const { medical } = useRecipient();
  if (!medical) return null;
  return (
    <RecipientScope token={props.token}>
      <Courses {...props} compact />
    </RecipientScope>
  );
}

function HealthTabs(props: HealthProps) {
  const { label } = useRecipient();
  const [tab, select] = useState("courses");
  return (
    <div className={visitStyles.page}>
      <h1>Моё здоровье</h1>
      <p className={visitStyles.meta}>Пациент: {label}</p>
      <TabProvider value={tab} onUpdate={select}>
        <TabList size="l" aria-label="Моё здоровье" contentOverflow="wrap">
          <Tab value="courses">Курсы</Tab>
          <Tab value="studies">Исследования</Tab>
        </TabList>
        <section
          className={styles.content}
          role="tabpanel"
          aria-label={tab === "courses" ? "Курсы" : "Исследования"}
        >
          {tab === "courses" ? <Courses {...props} /> : <Studies {...props} />}
        </section>
      </TabProvider>
    </div>
  );
}

function Loading() {
  return (
    <div className={visitStyles.loading} role="status" aria-label="Загружаем материалы">
      <Skeleton className={visitStyles.skeletonTitle} />
      <Skeleton className={visitStyles.skeletonLead} />
    </div>
  );
}

function Studies({ token, onVisit }: HealthProps) {
  const { data, checked, error, reload } = useVisits(token, 0);
  if (error) return <VisitIssue error={error} reload={reload} />;
  if (!data || !checked) return <Loading />;
  const rows = data.flatMap(({ name, startsAt, summary }) =>
    (summary?.studies ?? []).map((study) => ({
      name,
      startsAt,
      study,
      time: Date.parse(study.changedAt || study.publishedAt || startsAt || "") || 0,
    })),
  );
  if (!rows.length)
    return <p>Здесь появятся исследования, когда врач выдаст направления по итогам приёма.</p>;
  rows.sort((a, b) => b.time - a.time);
  return (
    <ul className={visitStyles.list}>
      {rows.map(({ name, startsAt, study }, i) => (
        <li className={styles.line} key={`${name}:${i}`}>
          <div className={styles.info}>
            <StudyStatus study={study} />
            {study.status === "AVAILABLE" && study.publishedAt && (
              <span className={visitStyles.meta}>Выдано {momentLabel(study.publishedAt)} МСК</span>
            )}
          </div>
          {name && (
            <Button
              size="l"
              onClick={() => onVisit(name)}
              aria-label={`Открыть визит ${momentLabel(startsAt)}: ${study.study}`}
            >
              Визит {momentLabel(startsAt)}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

const labels: Record<string, string> = {
  AVAILABLE: "Нужно выбрать время",
  BOOKED: "Запланировано",
  IN_PROGRESS: "Идёт приём",
  NEEDS_REVIEW: "Нужна сверка с врачом",
  COMPLETED: "Выполнено",
  CANCELLED: "Отменено",
};

function stepStatus(step: Step) {
  if (step.status === "COMPLETED" && !step.performedAt) return "NEEDS_REVIEW";
  return step.status ?? "NEEDS_REVIEW";
}

function nextInCourse(course: Course) {
  if (course.status !== "ACTIVE") return;
  return course.steps?.find((step) => !["COMPLETED", "CANCELLED"].includes(stepStatus(step)));
}

function Courses({ token, compact = false, ...actions }: HealthProps & { compact?: boolean }) {
  const { book } = useRecipient();
  const { data, error, reload } = useCourses(token);
  if (error) return <VisitIssue error={error} reload={reload} />;
  if (!data) return <Loading />;
  if (!data.length)
    return compact ? null : (
      <p>
        Курсов пока нет. Если врач назначит процедуры, они появятся здесь после выдачи назначения.
      </p>
    );
  if (compact) {
    const next = data
      .flatMap((course) => {
        const step = nextInCourse(course);
        return step
          ? [{ course, step, time: Date.parse(step.startsAt || step.window?.startsAt || "") || 0 }]
          : [];
      })
      .sort((a, b) => a.time - b.time)[0];
    if (!next) return null;
    return (
      <section className={styles.next}>
        <h2>Следующий шаг курса</h2>
        <strong>{next.course.displayName}</strong>
        <StepRow {...actions} course={next.course} step={next.step} />
        <RegistryPhone />
      </section>
    );
  }
  return data.map((course) => {
    const steps = course.steps ?? [];
    const count = (status: string) => steps.filter((step) => stepStatus(step) === status).length;
    const stopped = course.status === "STOPPED";
    return (
      <article className={styles.course} key={course.name}>
        <div className={visitStyles.row}>
          <h2>{course.displayName}</h2>
          {course.appointment && (
            <Button
              size="l"
              onClick={() => course.appointment && actions.onVisit(course.appointment)}
            >
              Исходный визит
            </Button>
          )}
        </div>
        {stopped && <p>Врач остановил курс. Выполненные процедуры сохранены.</p>}
        <p className={styles.progress}>
          <strong>
            Выполнено {count("COMPLETED")} из {steps.length}
          </strong>
          {!stopped && (
            <>
              {" "}
              · Запланировано: {count("BOOKED")} · {book ? "Выбрать время" : "Без записи"}:{" "}
              {count("AVAILABLE")}
            </>
          )}
        </p>
        {course.preparation && (
          <p>
            <b>Подготовка:</b> {course.preparation}
          </p>
        )}
        <ol className={visitStyles.list}>
          {steps.map((step) => (
            <li key={step.name}>
              <StepRow course={course} step={step} {...actions} />
            </li>
          ))}
        </ol>
        <RegistryPhone />
      </article>
    );
  });
}

function StepRow({
  course,
  step,
  onStep,
  onVisit,
}: Pick<HealthProps, "onVisit" | "onStep"> & { course: Course; step: Step }) {
  const { book, manage, medical } = useRecipient();
  const { name, etag, appointment, startsAt, performedAt, window } = step;
  const status = stepStatus(step);
  const { code } = course;
  return (
    <div className={styles.line}>
      <div className={styles.info}>
        <strong>
          Шаг {step.ordinal} ·{" "}
          {status === "AVAILABLE" && !book
            ? "Без записи"
            : (labels[status] ?? "Уточните статус в клинике")}
        </strong>
        {status === "COMPLETED" && <span>{momentLabel(performedAt)} МСК</span>}
        {startsAt && status !== "COMPLETED" && <span>Запись: {momentLabel(startsAt)} МСК</span>}
        {status === "AVAILABLE" && window && (
          <span>
            С {momentLabel(window.startsAt)} до {momentLabel(window.endsAt)} МСК
          </span>
        )}
      </div>
      {status === "AVAILABLE" &&
        course.status === "ACTIVE" &&
        book &&
        medical &&
        code &&
        name &&
        etag && (
          <Button
            size="xl"
            view="action"
            aria-label={`Выбрать время для шага ${step.ordinal}: ${course.displayName}`}
            onClick={() => onStep({ code, step: name, stepEtag: etag })}
          >
            Выбрать время
          </Button>
        )}
      {appointment && (book || manage) && (
        <Button
          size="l"
          onClick={() => onVisit(appointment)}
          aria-label={`Открыть визит шага ${step.ordinal}`}
        >
          Открыть визит
        </Button>
      )}
    </div>
  );
}
