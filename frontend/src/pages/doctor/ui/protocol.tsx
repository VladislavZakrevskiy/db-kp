import { Button, Checkbox } from "@gravity-ui/uikit";
import { useState } from "react";

import { encounterCommands } from "../../../features";
import { ApiError } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { useAction, useDraft } from "../../../shared/lib";
import { Field, History, Notice } from "../../../shared/ui";

type Version = MisApiTypes.components["schemas"]["v1Record"];
const fields = [
  ["complaints", "Жалобы"],
  ["history", "Анамнез"],
  ["examination", "Осмотр"],
  ["diagnosis", "Диагноз"],
  ["recommendations", "Рекомендации"],
  ["correctionReason", "Причина исправления протокола"],
] as const;

type Text = Record<(typeof fields)[number][0], string>;
export type VisitDraft = {
  base: number;
  protocol: Text;
  prescription: string;
  study: string;
};

function fromVersion(v?: Version): Text {
  return {
    complaints: v?.complaints ?? "",
    history: v?.history ?? "",
    examination: v?.examination ?? "",
    diagnosis: v?.diagnosis ?? "",
    recommendations: v?.recommendations ?? "",
    correctionReason: "",
  };
}

export function useVisitDraft(name: string, drafts: Map<string, VisitDraft>, records: Version[]) {
  const latest = records.reduce<Version | undefined>(
    (v, r) => ((r.version ?? 0) > (v?.version ?? 0) ? r : v),
    undefined,
  );
  const saved = fromVersion(latest);
  const version = latest?.version ?? 0;
  const [draft, patch] = useDraft<VisitDraft>(
    drafts.get(name) ?? {
      base: version,
      protocol: saved,
      prescription: "",
      study: "",
    },
  );
  const changed = (text: Text) => fields.some(([key]) => saved[key] !== text[key]);
  function update(values: Partial<VisitDraft>, committed = false) {
    const next = { ...(drafts.get(name) ?? draft), ...values };
    if (next.prescription || next.study || (!committed && changed(next.protocol)))
      drafts.set(name, next);
    else drafts.delete(name);
    patch(values);
  }
  return { draft, update, saved, version, dirty: changed(draft.protocol) };
}

export function ProtocolPreview({ protocol, version }: { protocol: Text; version: number }) {
  return (
    <div className="dr-preview">
      <strong>Для пациента · протокол версии {version}</strong>
      <p>Диагноз: {protocol.diagnosis}</p>
      <p>Рекомендации: {protocol.recommendations || "Нет"}</p>
    </div>
  );
}

type ProtocolProps = {
  name: string;
  closed: boolean;
  records: Version[];
  draft: VisitDraft;
  update: (values: Partial<VisitDraft>, committed?: boolean) => void;
  saved: Text;
  version: number;
  dirty: boolean;
  reload: () => void;
};

export function Protocol({
  name,
  closed,
  records,
  draft,
  update,
  saved,
  version,
  dirty,
  reload,
}: ProtocolProps) {
  const action = useAction();
  const [invalid, setInvalid] = useState(false);
  const [confirmed, setConfirmed] = useState<VisitDraft>();
  const publish = closed && confirmed === draft;
  const { protocol, base } = draft;
  const conflict = version !== base;
  const missing = !protocol.diagnosis.trim()
    ? "diagnosis"
    : closed && !protocol.correctionReason.trim()
      ? "correctionReason"
      : null;

  return (
    <form
      className="dr-protocol"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (missing) {
          setInvalid(true);
          event.currentTarget
            .querySelector<HTMLTextAreaElement>(`[data-field="${missing}"] textarea`)
            ?.focus();
          return;
        }
        if (conflict) return;
        action.run(async () => {
          try {
            const record = await encounterCommands.saveRecord({
              etag: String(base),
              ...(publish ? { publishToPatient: true } : {}),
              resource: { ...protocol, encounter: name },
            });
            update(
              { base: record.version ?? base + 1, protocol: { ...protocol, correctionReason: "" } },
              true,
            );
            reload();
          } catch (error) {
            if (!(error instanceof ApiError && error.code === 10)) throw error;
            reload();
          }
        });
      }}
    >
      <div className="dr-row">
        <span role="status">
          {version ? `Сохранена версия протокола ${version}.` : "Протокол ещё не сохранён"}
          {dirty && " · Черновик в этом окне"}
        </span>
        <Button type="submit" size="l" view="action" loading={action.busy} disabled={conflict}>
          Сохранить версию
        </Button>
      </div>
      <Notice error={action.error} />
      {conflict && (
        <div className="dr-conflict">
          <p role="alert">
            Ваша версия {base}, текущая {version}. Ввод сохранён в форме.
          </p>
          <div className="dr-actions">
            <Button onClick={reload}>Перечитать</Button>
            <Button onClick={() => update({ base: version, protocol: saved })}>
              Принять текущую
            </Button>
            <Button onClick={() => update({ base: version })}>
              Сверил версии: оставить мой ввод
            </Button>
          </div>
        </div>
      )}
      <div className="dr-fields">
        {fields.map(([key, label]) =>
          key === "correctionReason" && !closed && !base ? null : (
            <div key={key} data-field={key}>
              <Field
                area
                label={label}
                value={protocol[key]}
                disabled={action.busy}
                required={key === "diagnosis" || (key === "correctionReason" && closed)}
                error={
                  invalid && missing === key
                    ? key === "diagnosis"
                      ? "Введите диагноз: без него протокол не сохранить."
                      : "Укажите причину исправления протокола."
                    : undefined
                }
                onChange={(value) => update({ protocol: { ...protocol, [key]: value } })}
              />
            </div>
          ),
        )}
      </div>
      {closed && !conflict && (
        <>
          <ProtocolPreview protocol={protocol} version={base + 1} />
          <Checkbox
            checked={publish}
            disabled={action.busy || Boolean(missing)}
            onUpdate={(checked) => setConfirmed(checked ? draft : undefined)}
            content={`Выдать пациенту исправленный протокол версии ${base + 1}`}
          />
        </>
      )}
      {version > 0 && (
        <details open={conflict || undefined}>
          <summary>История протокола · {records.length}</summary>
          <Button onClick={() => update({ base: version, protocol: saved })}>
            Загрузить сохранённый текст в форму
          </Button>
          <History title="Версии" items={records} />
        </details>
      )}
    </form>
  );
}
