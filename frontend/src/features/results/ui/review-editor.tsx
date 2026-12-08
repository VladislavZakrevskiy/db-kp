import { useState } from "react";
import { isVersioned } from "../../../entities";
import { useAction, useDraft } from "../../../shared/lib";
import { resultsCommands } from "../model";
import { Btn, Field, Form, Notice } from "../../../shared/ui";

export function ReviewEditor({
  result,
  version,
  isAllowed,
  reload,
}: {
  result: string;
  version: number;
  isAllowed: boolean;
  reload: () => void;
}) {
  const [base, setBase] = useState(version);
  const [d, patch] = useDraft({ conclusion: "", correctionReason: "" });
  const a = useAction();

  return isAllowed ? (
    <>
      <Form
        onSubmit={() =>
          a.run(async () => {
            const r = await resultsCommands.createReview({
              etag: String(base),
              resource: { ...d, result },
            });

            if (isVersioned(r)) setBase(r.version);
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
          value={d.conclusion}
          onChange={(conclusion) => patch({ conclusion })}
        />
        {base > 0 && (
          <Field
            label="Причина исправления заключения"
            required
            value={d.correctionReason}
            onChange={(correctionReason) => patch({ correctionReason })}
          />
        )}
        <div className="bar">
          <Btn primary submit disabled={a.busy}>
            {base ? "Исправить заключение" : "Рассмотреть результат"}
          </Btn>
          {version !== base && (
            <Btn onClick={() => setBase(version)}>
              Сверил историю: принять версию {version}
            </Btn>
          )}
        </div>
      </Form>
      <Notice {...a} />
    </>
  ) : null;
}
