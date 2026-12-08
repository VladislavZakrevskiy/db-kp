import { forwardRef, useImperativeHandle, useRef, useState } from "react";

import { isVersioned } from "../../../entities";
import { ApiError } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { useAction, useDraft } from "../../../shared/lib";
import { encounterCommands } from "../model";
import { Btn, Field, Form, History, Notice } from "../../../shared/ui";

type Encounter = MisApiTypes.components["schemas"]["v1Encounter"];
type Record = MisApiTypes.components["schemas"]["v1Record"];

const BLANK = {
  complaints: "",
  history: "",
  examination: "",
  diagnosis: "",
  recommendations: "",
  correctionReason: "",
};

const LABELS = {
  complaints: "Жалобы",
  history: "Анамнез",
  examination: "Осмотр",
  diagnosis: "Диагноз",
  recommendations: "Рекомендации",
  correctionReason: "Причина исправления протокола",
};

const FIELDS: Array<keyof typeof LABELS> = [
  "complaints",
  "history",
  "examination",
  "diagnosis",
  "recommendations",
  "correctionReason",
];

const CONFLICT_CODE = 10;
const DIAGNOSIS_REQUIRED = "Введите диагноз: без него протокол не сохранить.";

export type ProtocolHandle = { save: () => void };

function values(r?: Record) {
  return {
    ...BLANK,
    complaints: r?.complaints ?? "",
    history: r?.history ?? "",
    examination: r?.examination ?? "",
    diagnosis: r?.diagnosis ?? "",
    recommendations: r?.recommendations ?? "",
  };
}

export function latestRecord(records: Record[]): Record | undefined {
  return records.reduce<Record | undefined>(
    (best, r) => ((r.version ?? 0) > (best?.version ?? 0) ? r : best),
    undefined,
  );
}

export const Protocol = forwardRef<
  ProtocolHandle,
  { encounter: Encounter; records: Record[]; reload: () => void }
>(function Protocol({ encounter, records, reload }, ref) {
  const latest = latestRecord(records);
  const [d, patch] = useDraft(values(latest));
  const [base, setBase] = useState(latest?.version ?? 0);
  const [diagnosisError, setDiagnosisError] = useState("");
  const [conflict, setConflict] = useState<{ mine: number }>();
  const formRef = useRef<HTMLDivElement>(null);
  const a = useAction();

  function focusDiagnosis() {
    formRef.current
      ?.querySelector<HTMLElement>('[aria-label="Диагноз"]')
      ?.focus();
  }

  function save() {
    if (!d.diagnosis.trim()) {
      setDiagnosisError(DIAGNOSIS_REQUIRED);
      focusDiagnosis();
      return;
    }

    a.run(async () => {
      try {
        const r = await encounterCommands.saveRecord({
          etag: String(base),
          resource: { ...d, encounter: encounter.name },
        });

        if (isVersioned(r)) setBase(r.version);
        patch({ correctionReason: "" });
        setConflict(undefined);
        reload();
        a.setNote(`Сохранена версия протокола ${r.version}.`);
      } catch (error) {
        if (error instanceof ApiError && error.code === CONFLICT_CODE) {
          setConflict({ mine: base });
          reload();
          return;
        }

        throw error;
      }
    });
  }

  useImperativeHandle(ref, () => ({ save }));

  return (
    <div ref={formRef}>
      <h3>Протокол осмотра</h3>
      <p>
        Основа формы: версия {base}. Последняя сохранённая:{" "}
        {latest?.version ?? 0}.
      </p>
      {conflict && (
        <div className="error">
          <p role="alert">
            Ваша версия {conflict.mine}, текущая {latest?.version ?? "—"}. Ввод
            сохранён в форме.
          </p>
          <div className="bar">
            <Btn
              onClick={() => {
                if (latest && isVersioned(latest)) setBase(latest.version);
                setConflict(undefined);
                reload();
              }}
            >
              Перечитать
            </Btn>

            <Btn
              onClick={() => {
                patch(values(latest));
                if (latest && isVersioned(latest)) setBase(latest.version);
                setConflict(undefined);
              }}
            >
              Принять текущую
            </Btn>
          </div>
        </div>
      )}

      <Form onSubmit={save}>
        <div className="grid">
          {FIELDS.filter(
            (k) => k !== "correctionReason" || encounter.closedAt || base > 0,
          ).map((k) => (
            <Field
              key={k}
              label={LABELS[k]}
              area
              value={d[k]}
              required={
                k === "diagnosis" ||
                (k === "correctionReason" && !!encounter.closedAt)
              }
              error={k === "diagnosis" ? diagnosisError : undefined}
              onChange={(v) => {
                patch({ [k]: v });
                if (k === "diagnosis") setDiagnosisError("");
              }}
            />
          ))}
        </div>

        <div className="bar">
          {base !== latest?.version && latest && (
            <Btn
              onClick={() => {
                if (isVersioned(latest)) setBase(latest.version);
              }}
            >
              Сверил версии: сохранить мой ввод поверх последней
            </Btn>
          )}
          {latest && (
            <Btn
              onClick={() => {
                patch(values(latest));
                if (isVersioned(latest)) setBase(latest.version);
              }}
            >
              Загрузить сохранённый текст в форму
            </Btn>
          )}
        </div>
      </Form>
      <Notice {...a} />
      <History title="История протокола" items={records} />
    </div>
  );
});
