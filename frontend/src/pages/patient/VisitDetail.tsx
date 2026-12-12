import { Button, Skeleton } from "@gravity-ui/uikit";
import { useLayoutEffect, useRef, useState } from "react";

import { Confirm, Field } from "../../shared/ui";
import { type MyAppointment, portal } from "./api";
import { useRecipient } from "./family";
import { errorCode, useAccessDenied, useVisit, visitPath } from "./VisitData";
import {
  momentLabel,
  RegistryPhone,
  VisitHeading,
  VisitIssue,
  VisitMaterials,
} from "./VisitPresentation";
import type { VisitsProps } from "./Visits";
import styles from "./Visits.module.css";

type DetailProps = Pick<VisitsProps, "token" | "onBook"> & {
  name: string;
  revision: number;
  refresh: () => void;
  onVisit?: VisitsProps["onVisit"];
  onCancelled?: () => void;
};

type Cancellation = {
  etag: string;
  requestId: string;
  reason: string;
  pending: boolean;
  uncertain: boolean;
  error?: string;
};

export function VisitDetail({
  token,
  name,
  revision,
  refresh,
  onVisit,
  onBook,
  onCancelled,
}: DetailProps) {
  const { data: visit, checked, error, reload } = useVisit(token, name, revision);
  const { base, book, manage, label } = useRecipient();
  const denied = useAccessDenied();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [dialog, setDialog] = useState<Cancellation>();
  const [notice, setNotice] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const editable =
    manage &&
    !error &&
    !cancelled &&
    visit?.status === "BOOKED" &&
    Date.parse(visit.startsAt ?? "") > (checked ?? 0);
  const changed = !editable || visit?.etag !== dialog?.etag;

  async function cancel() {
    if (!dialog || dialog.pending || changed || !dialog.reason.trim()) return;
    const { requestId, etag, reason } = dialog;
    setDialog({ ...dialog, pending: true, error: undefined });
    try {
      await portal<MyAppointment>(token, `${visitPath(base, name)}:cancel`, {
        etag,
        reason: reason.trim(),
        requestId,
      });
      if (!mounted.current) return;
      setCancelled(true);
      setDialog(undefined);
      onCancelled?.();
      refresh();
    } catch (failure) {
      if (!mounted.current) return;
      const code = errorCode(failure);
      if (code === 3) {
        setDialog({
          ...dialog,
          requestId: crypto.randomUUID(),
          uncertain: false,
          error: "Проверьте причину отмены.",
        });
      } else if (code === 9 || code === 10) {
        setDialog(undefined);
        setNotice("Запись уже изменилась. Проверьте актуальные данные перед повторной отменой.");
        refresh();
      } else if (code === 5 || code === 7 || code === 16) {
        denied();
      } else {
        setDialog({
          ...dialog,
          uncertain: true,
          error: "Ответ не получен. Проверяем состояние записи. Можно повторить ту же отмену.",
        });
        refresh();
      }
    }
  }

  if (!visit) {
    return error ? (
      <VisitIssue error={error} reload={reload} />
    ) : (
      <div className={styles.loading} role="status" aria-label="Загружаем визит">
        <Skeleton className={styles.skeletonTitle} />
        <Skeleton className={styles.skeletonLead} />
        <Skeleton className={styles.skeletonText} />
        <Skeleton className={styles.skeletonDetail} />
      </div>
    );
  }
  const Title = onVisit ? "h2" : "h1";
  return (
    <article className={styles.detail} aria-label="Визит">
      <div className={styles.row}>
        <Title>Визит</Title>
        {onVisit && (
          <Button view="flat" onClick={() => onVisit(name)}>
            Открыть отдельно
          </Button>
        )}
      </div>
      {!onVisit && <p className={styles.meta}>Пациент: {label}</p>}
      {error && <VisitIssue error={error} checked={checked} reload={reload} />}
      {notice && <p role="alert">{notice}</p>}
      {!book && !manage ? (
        <p>
          {momentLabel(visit.startsAt)} МСК · {visit.doctorFullName}
        </p>
      ) : cancelled && visit.status !== "CANCELLED" ? (
        <p role="status">Запись отменена. Обновляем данные…</p>
      ) : (
        <>
          <VisitHeading visit={visit} now={checked ?? 0} />
          <div className={styles.actions}>
            {editable && (
              <>
                {visit.publicKey && (
                  <Button size="xl" view="action" onClick={() => onBook(visit.publicKey, visit)}>
                    Перенести
                  </Button>
                )}
                <Button
                  size="xl"
                  view="flat-danger"
                  disabled={!visit.etag}
                  onClick={() => {
                    if (!visit.etag) return;
                    setNotice("");
                    setDialog({
                      etag: visit.etag,
                      reason: "",
                      requestId: crypto.randomUUID(),
                      pending: false,
                      uncertain: false,
                    });
                  }}
                >
                  Отменить запись
                </Button>
              </>
            )}
            {book &&
              !error &&
              (visit.status === "COMPLETED" || visit.status === "CANCELLED") &&
              visit.publicKey && (
                <Button size="xl" view="outlined-action" onClick={() => onBook(visit.publicKey)}>
                  Записаться повторно
                </Button>
              )}
          </div>
        </>
      )}
      <RegistryPhone />
      <VisitMaterials visit={visit} />
      {dialog && (
        <Confirm
          open
          title="Отменить запись?"
          confirmLabel={dialog.uncertain ? "Повторить отмену" : "Отменить запись"}
          busy={dialog.pending}
          disabled={changed || !dialog.reason.trim()}
          onClose={() => setDialog(undefined)}
          onConfirm={cancel}
        >
          <p>
            Пациент: {label}
            <br />
            {visit.doctorFullName} · {momentLabel(visit.startsAt)} МСК
          </p>
          <Field
            label="Причина отмены"
            area
            required
            value={dialog.reason}
            disabled={dialog.pending || dialog.uncertain || changed}
            onChange={(reason) => setDialog({ ...dialog, reason, error: undefined })}
          />
          {changed ? (
            <p role="alert">
              {visit.status === "CANCELLED"
                ? "Запись отменена."
                : "Данные изменились или недоступны. Закройте окно и проверьте запись."}
            </p>
          ) : (
            dialog.error && <p role="alert">{dialog.error}</p>
          )}
        </Confirm>
      )}
    </article>
  );
}
