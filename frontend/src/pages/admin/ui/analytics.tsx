import { useState } from "react";

import { Button, Link, Skeleton, Text } from "@gravity-ui/uikit";

import type { Staff } from "../../../entities/staff";
import { useLiveList, useLiveRead } from "../../../features";
import { api } from "../../../shared/api";
import { fmt, useAction } from "../../../shared/lib";
import styles from "../admin.module.css";
import {
  Section,
  AdminConfirm,
  AdminNotice,
  AdminPagination,
  AdminTable,
} from "./admin-kit";
import { useReadOnly } from "./use-read-only";

const PERCENT = new Intl.NumberFormat("ru-RU", {
  style: "percent",
  maximumFractionDigits: 2,
});

async function loadStudioUrl(signal: AbortSignal) {
  const response = await fetch("/bi-config.json", {
    signal,
    cache: "no-store",
  });

  if (!response.ok) throw new Error("Не удалось получить настройки BI-студии.");
  const config = await response.json();
  if (config?.url === null) return null;
  const url =
    typeof config?.url === "string" && URL.canParse(config.url) ? new URL(config.url) : null;

  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("Некорректный адрес BI-студии.");

  if (
    (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
    window.location.hostname.includes(".") &&
    !window.location.hostname.endsWith(".localhost")
  ) {
    const base = window.location.hostname.replace(/^(www|admin|api|landing)\./, "");
    url.hostname = `metabase.${base}`;
    url.protocol = "https:";
    url.port = "";
  }

  return url.href;
}

export function Analytics({
  revision,
  staff,
  error,
  directoryLoading,
}: {
  revision: number;
  staff: Staff[];
  error?: string;
  directoryLoading: boolean;
}) {
  const [refresh, reload] = useState(0);
  const studio = useLiveRead("studio", loadStudioUrl, revision);
  const [month, setMonth] = useState("");
  const [filter, set] = useState("");
  const work = useLiveList({
    load: api.workload,
    query: { month: filter },
    revision: revision + refresh,
  });
  const staffNames = new Map(staff.map((item) => [item.name, item.fullName]));

  return (
    <Section
      title="Месячная загрузка врачей"
      actions={
        studio.loading ? (
          <Skeleton variant="text" width={156} />
        ) : studio.data ? (
          <Link
            href={studio.data}
            target="_blank"
            rel="noopener noreferrer"
            title="Отдельное окно и отдельный вход"
          >
            Открыть BI-студию
          </Link>
        ) : studio.data === null ? (
          <Text color="secondary">BI-студия не подключена</Text>
        ) : null
      }
    >
      <AdminNotice error={studio.error} />
      <form
        className={styles.filters}
        onSubmit={(event) => {
          event.preventDefault();
          set(month);
          reload((n) => n + 1);
        }}
      >
        <label className={styles.nativeField}>
          <Text variant="body-1" color="secondary">
            Месяц нагрузки
          </Text>
          <input type="month" value={month} onChange={(event) => setMonth(event.target.value)} />
        </label>
        <div>
          <Button size="l" type="submit" view="action">
            Перечитать сводку
          </Button>
        </div>
      </form>

      <AdminTable
        data={work.items}
        columns={[
          { id: "month", name: "Месяц", template: (r) => r.month ?? "—" },
          {
            id: "doctor",
            name: "Врач",
            template: (r) => staffNames.get(r.doctor) ?? "Сотрудник без подписи",
          },
          {
            id: "workingMinutes",
            name: "Рабочие минуты",
            template: (r) => r.workingMinutes ?? 0,
          },
          {
            id: "completedCount",
            name: "Завершено приёмов",
            template: (r) => r.completedCount ?? 0,
          },
          {
            id: "completedMinutes",
            name: "Минут приёма",
            template: (r) => r.completedMinutes ?? 0,
          },
          {
            id: "utilization",
            name: "Загрузка",
            template: (r) => (r.utilization == null ? "—" : PERCENT.format(r.utilization)),
          },
          {
            id: "delta",
            name: "Изменение, п.п.",
            template: (r) =>
              r.delta == null
                ? "—"
                : (r.delta * 100).toLocaleString("ru-RU", {
                    maximumFractionDigits: 2,
                  }),
          },
          {
            id: "refreshedAt",
            name: "Снимок обновлён (МСК)",
            template: (r) => (
              <>
                {fmt(r.refreshedAt)}
                {r.refreshedAt && Date.now() - Date.parse(r.refreshedAt) > 86400000 && (
                  <Text color="warning"> · старше суток</Text>
                )}
              </>
            ),
          },
        ]}
        getRowId={(r) => [r.month, r.doctor].filter(Boolean).join("|")}
        loading={work.loading || directoryLoading}
        error={work.error || error}
        emptyMessage="За этот месяц данных нет"
      />
      <AdminPagination p={work} />
    </Section>
  );
}

export function Snapshot({ revision, onSaved }: { revision: number; onSaved: () => void }) {
  const readOnly = useReadOnly();
  const status = useLiveRead("snapshot", api.analyticsStatus, revision);
  const action = useAction();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [startedAt, setStartedAt] = useState<string>();
  const publishedAt = status.data?.refreshedAt;

  return (
    <Section
      title="Обновление витрин"
      editable
      actions={
        !readOnly && (
          <Button
            size="l"
            view="action"
            loading={action.busy}
            disabled={action.busy}
            onClick={() => {
              if (action.busy) return;
              setConfirmPublish(true);
            }}
          >
            {action.busy ? "Публикация уже идёт…" : "Обновить витрины"}
          </Button>
        )
      }
    >
      <AdminTable
        data={status.data ? [status.data] : []}
        getRowId={() => "workload"}
        loading={status.loading}
        initialRows={1}
        error={status.error}
        emptyMessage="Снимка пока нет."
        columns={[
          { id: "name", name: "Витрина", template: () => "Месячная загрузка врачей и BI-дашборд" },
          {
            id: "time",
            name: "Последнее успешное обновление (МСК)",
            template: () => (publishedAt ? fmt(publishedAt) : "Снимка пока нет."),
          },
          {
            id: "state",
            name: "Состояние",
            template: () =>
              action.busy ? (
                `Публикация идёт с ${fmt(startedAt)}`
              ) : !publishedAt ? (
                "Не опубликовано"
              ) : Date.now() - Date.parse(publishedAt) > 86400000 ? (
                <Text color="warning">Снимок старше суток</Text>
              ) : (
                "Обновлено за последние сутки"
              ),
          },
        ]}
      />
      <AdminConfirm
        open={confirmPublish && !readOnly}
        title="Обновить витрины?"
        confirmLabel={action.busy ? "Публикация уже идёт…" : "Опубликовать витрины"}
        busy={action.busy}
        disabled={action.busy}
        danger={false}
        onClose={() => setConfirmPublish(false)}
        onConfirm={() =>
          action.run(async () => {
            setStartedAt(new Date().toISOString());
            const result = await api.refreshAnalytics({});
            action.setNote(`Витрины опубликованы (МСК): ${fmt(result.refreshedAt)}.`);
            onSaved();
            setConfirmPublish(false);
          })
        }
      >
        <p>
          Публикуются витрины месячной загрузки врачей и BI-дашборд. Медицинские тексты в публикацию
          не попадают.
        </p>
        <p>Текущий снимок: {publishedAt ? fmt(publishedAt) : "снимка ещё нет"}.</p>
        {action.busy && (
          <p role="status">
            Публикация уже идёт
            {startedAt ? ` с ${fmt(startedAt)}` : ""}. Второй клик не нужен.
          </p>
        )}
        <p>Действие видно в интерфейсе и сохранится в техническом аудите.</p>
        {action.error && <p role="alert">{action.error}</p>}
      </AdminConfirm>
      <AdminNotice error={action.error} note={action.busy ? undefined : action.note} />
    </Section>
  );
}
