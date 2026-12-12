import { Button } from "@gravity-ui/uikit";
import { useEffect, useRef, useState } from "react";
import type { Appointment } from "../../../entities/appointment";
import { useRead } from "../../../shared/lib";
import { Notice } from "../../../shared/ui";
import { courseApi } from "../course-api";
import { CourseCard, type Decision } from "./course-card";
import { CourseDecision } from "./course-decision";
import { ListSkeleton } from "./loading";
import { Performance } from "./performance";
import { PrescribeCourse } from "./prescribe-course";

export function Courses({
  encounter,
  appointment,
  closed,
}: {
  encounter: string;
  appointment?: Appointment;
  closed: boolean;
}) {
  const [dialog, setDialog] = useState<Decision | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const courses = useRead(encounter, (signal) => courseApi.list(encounter, signal));
  const fact = useRead(appointment?.service || !appointment ? encounter : null, (signal) =>
    courseApi.performance(encounter, signal),
  );
  const loading = courses.loading || fact.loading;
  const restore = useRef(false);
  function saved(message: string) {
    setDialog(null);
    setNotice(message);
    restore.current = true;
    courses.refresh();
    fact.refresh();
  }
  useEffect(() => {
    if (!loading && restore.current) {
      restore.current = false;
      heading.current?.focus();
    }
  }, [loading]);
  return (
    <section role="tabpanel" aria-label="Услуга и курсы" aria-busy={loading}>
      <div className="dr-row">
        <h3 ref={heading} tabIndex={-1}>
          Услуга и курсы
        </h3>
        <div className="dr-actions">
          <Button disabled={loading} onClick={() => saved("")}>
            Обновить данные
          </Button>
          {!closed && (
            <Button view="action" onClick={() => setDialog("new")}>
              Назначить курс
            </Button>
          )}
        </div>
      </div>
      {notice && <p role="status">{notice}</p>}
      <Notice error={courses.error || fact.error} />
      {loading && <ListSkeleton rows={3} />}
      {fact.data !== undefined && (appointment?.service || fact.data) && (
        <Performance
          encounter={encounter}
          service={appointment?.service}
          fact={fact.data}
          closed={closed}
          saved={saved}
        />
      )}
      {!appointment?.service && !fact.data && !fact.loading && !fact.error && (
        <p>Услуга в записи не указана.</p>
      )}
      <h3>Курсы, назначенные на этом приёме</h3>
      {courses.data?.length === 0 && <p>На этом приёме курсы не назначались.</p>}
      {courses.data?.map((course) => (
        <CourseCard key={course.name} course={course} decide={setDialog} />
      ))}
      {dialog === "new" ? (
        <PrescribeCourse encounter={encounter} close={() => setDialog(null)} saved={saved} />
      ) : (
        dialog && (
          <CourseDecision
            encounter={encounter}
            decision={dialog}
            close={() => setDialog(null)}
            saved={saved}
          />
        )
      )}
    </section>
  );
}
