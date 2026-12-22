import { useState } from "react";
import { isVersioned } from "../../../entities";
import type { MisApiTypes } from "../../../shared/api/mis";
import { useAction, useDraft, stamp } from "../../../shared/lib";
import { resultsCommands } from "../model/commands";
import { Btn, Field, Form, Notice } from "../../../shared/ui";

type Result = MisApiTypes.components["schemas"]["v1Result"];

export function ResultEditor({
  referral,
  version,
  onSaved,
}: {
  referral: string;
  version: number;
  onSaved: (r: Result) => void;
}) {
  const [base, setBase] = useState(version);
  const [d, patch] = useDraft({
    performed: "",
    source: "",
    resultText: "",
    correctionReason: "",
  });
  const a = useAction();

  return (
    <Form
      onSubmit={() =>
        a.run(async () => {
          const r = await resultsCommands.createResult({
            etag: String(base),
            resource: {
              referral,
              performedAt: stamp(d.performed),
              source: d.source,
              resultText: d.resultText,
              correctionReason: d.correctionReason,
            },
          });

          if (isVersioned(r)) setBase(r.version);
          patch({ correctionReason: "" });
          onSaved(r);
          a.setNote(`Результат сохранён: версия ${r.version}.`);
        })
      }
    >
      <h3>{base ? "Исправление результата" : "Регистрация результата"}</h3>
      <div className="grid">
        <Field
          label="Время исследования (МСК)"
          type="datetime-local"
          required
          value={d.performed}
          onChange={(performed) => patch({ performed })}
        />
        <Field
          label="Источник результата"
          required
          value={d.source}
          onChange={(source) => patch({ source })}
        />
      </div>

      <Field
        label="Содержание результата"
        area
        required
        value={d.resultText}
        onChange={(resultText) => patch({ resultText })}
      />
      {base > 0 && (
        <Field
          label="Причина исправления результата"
          required
          value={d.correctionReason}
          onChange={(correctionReason) => patch({ correctionReason })}
        />
      )}

      <div className="bar">
        <Btn primary submit disabled={a.busy}>
          Сохранить результат
        </Btn>
        {version !== base && (
          <Btn onClick={() => setBase(version)}>
            Сверил историю: принять версию {version}
          </Btn>
        )}
      </div>
      <Notice {...a} />
    </Form>
  );
}
