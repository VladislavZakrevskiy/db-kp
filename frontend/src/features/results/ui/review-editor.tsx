import { Checkbox } from "@gravity-ui/uikit";
import styles from "./results.module.css";
import { useState } from "react";
import { isVersioned } from "../../../entities";
import { useAction, useDraft } from "../../../shared/lib";
import { resultsCommands } from "../model/commands";
import { Btn, Field, Form, Notice } from "../../../shared/ui";

export function ReviewEditor({
  result,
  resultVersion,
  resultText,
  version,
  isAllowed,
  reload,
}: {
  result: string;
  resultVersion?: number;
  resultText?: string;
  version: number;
  isAllowed: boolean;
  reload: () => void;
}) {
  const [base, setBase] = useState(version);
  const [d, patch] = useDraft({ conclusion: "", correctionReason: "" });
  const a = useAction();
  const [confirmed, setConfirmed] = useState<{ draft: typeof d; result: string; base: number }>();
  const publish = confirmed?.draft === d && confirmed.result === result && confirmed.base === base;

  return isAllowed ? (
    <>
      <Form
        onSubmit={() =>
          a.run(async () => {
            const r = await resultsCommands.createReview({
              etag: String(base),
              ...(publish ? { publishToPatient: true } : {}),
              resource: { ...d, result },
            });

            if (isVersioned(r)) setBase(r.version);
            setConfirmed(undefined);
            patch({ correctionReason: "" });
            reload();
            a.setNote(`Заключение сохранено: версия ${r.version}.`);
          })
        }
      >
        <Field
          label="Заключение врача"
          area
          required
          disabled={a.busy}
          value={d.conclusion}
          onChange={(conclusion) => patch({ conclusion })}
        />
        {base > 0 && (
          <Field
            label="Причина исправления заключения"
            required
            disabled={a.busy}
            value={d.correctionReason}
            onChange={(correctionReason) => patch({ correctionReason })}
          />
        )}
        {resultVersion && d.conclusion.trim() ? (
          <div className={styles.preview}>
            <strong>Для пациента · результат версии {resultVersion}</strong>
            <p>{resultText}</p>
            <p>
              Заключение версии {base + 1}: {d.conclusion}
            </p>
            <Checkbox
              checked={publish}
              disabled={a.busy || base !== version}
              onUpdate={(checked) => setConfirmed(checked ? { draft: d, result, base } : undefined)}
              content={`Выдать пациенту заключение версии ${base + 1} к результату версии ${resultVersion}`}
            />
          </div>
        ) : null}
        <div className="bar">
          <Btn primary submit disabled={a.busy || base !== version}>
            {base ? "Исправить заключение" : "Рассмотреть результат"}
          </Btn>
          {version !== base && (
            <Btn onClick={() => setBase(version)}>Сверил историю: принять версию {version}</Btn>
          )}
        </div>
      </Form>
      <Notice {...a} />
    </>
  ) : null;
}
