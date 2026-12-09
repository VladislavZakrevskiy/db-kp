import { useState } from "react";
import { api } from "../../../shared/api";
import { useLiveList, useLiveRead } from "../../../features";
import { useAction, fmt } from "../../../shared/lib";
import {
  Btn,
  Confirm,
  Field,
  Form,
  Notice,
  Pages,
  Panel,
  Table,
} from "../../../shared/ui";
import styles from "../admin.module.css";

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
    typeof config?.url === "string" && URL.canParse(config.url)
      ? new URL(config.url)
      : null;

  if (
    !url ||
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Некорректный адрес BI-студии.");

  if (
    (url.hostname === "127.0.0.1" || url.hostname === "localhost") &&
    window.location.hostname.includes(".") &&
    !window.location.hostname.endsWith(".localhost")
  ) {
    const base = window.location.hostname.replace(
      /^(www|admin|api|landing)\./,
      "",
    );
    url.hostname = `metabase.${base}`;
    url.protocol = "https:";
    url.port = "";
  }

  return url.href;
}

export function Analytics({ revision }: { revision: number }) {
  const studio = useLiveRead("studio", loadStudioUrl, revision);
  const [month, setMonth] = useState("");
  const [filter, set] = useState("");
  const work = useLiveList({
    load: api.workload,
    query: { month: filter },
    revision,
  });
  const staff = useLiveList({ load: api.staff, query: {}, revision });
  const staffNames = new Map(
    staff.items.map((item) => [item.name, item.fullName]),
  );

  return (
    <>
      <Panel kicker="Исследования" title="BI-студия">
        <Notice {...studio} />
        {studio.data === null && <p>BI-студия не подключена</p>}
        {studio.data && (
          <p>
            <a href={studio.data} target="_blank" rel="noopener noreferrer">
              Открыть BI-студию
            </a>{" "}
            · отдельное окно и отдельный вход
          </p>
        )}
      </Panel>

      <Panel kicker="Аналитика" title="Месячная загрузка врачей">
        <p>
          Контрольная сверка по врачам. Это снимок, а не оперативное расписание.
        </p>
        <Form
          onSubmit={() => {
            set(month);
            work.reload();
          }}
        >
          <Field
            label="Месяц нагрузки"
            type="month"
            value={month}
            onChange={setMonth}
          />
          <Btn submit>Перечитать сводку</Btn>
        </Form>
        <Notice
          error={work.error}
          loading={work.loading && work.items.length > 0}
        />
        <Table
          cols={[
            "Месяц",
            "Врач",
            "Рабочие минуты",
            "Завершено приёмов",
            "Минут приёма",
            "Загрузка",
            "Изменение, п.п.",
            "Снимок обновлён (МСК)",
          ]}
          rows={work.items.map((r) => [
            r.month,
            staffNames.get(r.doctor) ?? r.doctor,
            r.workingMinutes ?? 0,
            r.completedCount ?? 0,
            r.completedMinutes ?? 0,
            r.utilization == null ? "—" : PERCENT.format(r.utilization),
            r.delta == null
              ? "—"
              : (r.delta * 100).toLocaleString("ru-RU", {
                  maximumFractionDigits: 2,
                }),
            <>
              {fmt(r.refreshedAt)}
              {r.refreshedAt &&
                Date.now() - Date.parse(r.refreshedAt) > 86400000 && (
                  <strong> · старше суток</strong>
                )}
            </>,
          ])}
          loading={work.loading}
          error={work.error}
          empty="За этот месяц данных нет"
          emptyAction={{ label: "Перечитать сводку", onClick: work.reload }}
        />
        <Pages p={work} />
      </Panel>
    </>
  );
}

export function Snapshot({
  revision,
  onSaved,
}: {
  revision: number;
  onSaved: () => void;
}) {
  const status = useLiveRead("snapshot", api.analyticsStatus, revision);
  const action = useAction();
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [startedAt, setStartedAt] = useState<string>();
  const publishedAt = status.data?.refreshedAt;

  return (
    <Panel kicker="Публикация" title="Обновление витрин">
      <Notice {...status} />
      <p role="status">
        {publishedAt ? (
          <>
            Последнее успешное обновление (МСК): {fmt(publishedAt)}
            {Date.now() - Date.parse(publishedAt) > 86400000 && (
              <strong> · старше суток</strong>
            )}
          </>
        ) : (
          "Снимка пока нет."
        )}
      </p>
      {action.busy && (
        <p className={styles.publishState}>
          Публикация уже идёт
          {startedAt ? ` с ${fmt(startedAt)}` : ""}. Повторный запуск не нужен.
        </p>
      )}

      <Btn
        disabled={action.busy}
        onClick={() => {
          if (action.busy) return;
          setConfirmPublish(true);
        }}
      >
        {action.busy ? "Публикация уже идёт…" : "Обновить витрины"}
      </Btn>

      <Confirm
        open={confirmPublish}
        title="Обновить витрины?"
        confirmLabel={
          action.busy ? "Публикация уже идёт…" : "Опубликовать витрины"
        }
        busy={action.busy}
        disabled={action.busy}
        onClose={() => setConfirmPublish(false)}
        onConfirm={() =>
          action.run(async () => {
            setStartedAt(new Date().toISOString());
            const result = await api.refreshAnalytics({});
            action.setNote(
              `Витрины опубликованы (МСК): ${fmt(result.refreshedAt)}.`,
            );
            status.reload();
            onSaved();
            setConfirmPublish(false);
          })
        }
      >
        <p>
          Публикуются витрины месячной загрузки врачей и BI-дашборд. Медицинские
          тексты в публикацию не попадают.
        </p>
        <p>
          Текущий снимок:{" "}
          {publishedAt ? fmt(publishedAt) : "снимка ещё нет"}.
        </p>
        {action.busy && (
          <p role="status">
            Публикация уже идёт
            {startedAt ? ` с ${fmt(startedAt)}` : ""}. Второй клик не нужен.
          </p>
        )}
        <p>Действие видно в интерфейсе и сохранится в техническом аудите.</p>
        {action.error && <p role="alert">{action.error}</p>}
      </Confirm>
      <Notice {...action} />
    </Panel>
  );
}
