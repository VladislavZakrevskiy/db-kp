import { useState } from "react";
import { isNamed } from "../../../entities";
import { api } from "../../../shared/api";
import { fmt } from "../../../shared/lib";
import { Btn, Facts, Notice, Panel, Table } from "../../../shared/ui";
// eslint-disable-next-line boundaries/dependencies -- helper of the features layer
import { useLiveList, useLiveRead } from "../../lib/live";
import { latest, Reviews } from "./reviews";
import { ResultEditor } from "./result-editor";

export type ResultsProps = {
  name: string;
  doctor: string;
  preferred?: string;
  revision: number;
  onSaved: () => void;
};

export function Results({
  name,
  doctor,
  preferred,
  revision,
  onSaved,
}: ResultsProps) {
  const ref = useLiveRead(name, (s) => api.referral(name, s), revision);
  const rows = useLiveList({
    load: api.results,
    query: { referral: name },
    revision,
  });
  const [picked, setPicked] = useState("");
  const [known, setKnown] = useState<number>();
  const version = rows.items && latest(rows.items);
  if (version !== undefined && known !== version) setKnown(version);
  const list = rows.items ?? [];
  const selected =
    list.find((r) => r.name === (picked || preferred)) ??
    list.find((r) => r.version === known);
  const allow = ref.data?.responsibleDoctor === doctor && !ref.data.cancelledAt;

  return (
    <Panel kicker="Направление" title="Результаты исследования">
      <Notice error={ref.error || rows.error} />
      <div aria-busy={ref.loading || rows.loading}>
      {!ref.error && ref.data && (
        <>
          <Facts value={ref.data} />
          {!rows.error && (
            <>
              {allow && known !== undefined && (
                <ResultEditor
                  referral={name}
                  version={known}
                  onSaved={(r) => {
                    if (isNamed(r)) setPicked(r.name);
                    rows.reload();
                    onSaved();
                  }}
                />
              )}
              <h3>Версии результата</h3>
              <Btn onClick={rows.reload}>Перечитать версии результата</Btn>
              {rows.loading && list.length === 0 ? (
                <div role="status" aria-live="polite" className="hint">
                  Загрузка результатов…
                </div>
              ) : (
              <Table
                cols={[
                  "Версия",
                  "Источник",
                  "Время исследования (МСК)",
                  "Причина исправления",
                  "Действие",
                ]}
                rows={list.map((r) => [
                  r.version,
                  r.source,
                  fmt(r.performedAt),
                  r.correctionReason || "—",
                  <Btn
                  onClick={() => {
                    if (isNamed(r)) setPicked(r.name);
                  }}
                >
                    Открыть версию {r.version}
                  </Btn>,
                ])}
                loading={rows.loading}
                error={rows.error}
                empty="Версий результата нет"
                emptyAction={{
                  label: "Перечитать версии результата",
                  onClick: rows.reload,
                }}
              />
              )}
              {selected && (
                <Reviews
                  key={selected.name}
                  selected={selected}
                  isAllowed={allow}
                  revision={revision}
                  onSaved={onSaved}
                />
              )}
            </>
          )}
        </>
      )}
      </div>
    </Panel>
  );
}
