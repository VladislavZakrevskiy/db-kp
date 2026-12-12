import { useState } from "react";

import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { Btn, Drawer, Facts, History, Notice, TableSkeleton } from "../../../shared/ui";
// eslint-disable-next-line boundaries/dependencies -- helper of the features layer
import { useLiveList } from "../../lib/live";
import { ReviewEditor } from "./review-editor";

type Result = MisApiTypes.components["schemas"]["v1Result"];

export function latest<T extends { version?: number }>(rows: T[]) {
  return rows.reduce((v, r) => Math.max(v, r.version ?? 0), 0);
}

export function Reviews({
  selected,
  isAllowed,
  revision,
  onSaved,
}: {
  selected: Result;
  isAllowed: boolean;
  revision: number;
  onSaved: () => void;
}) {
  const history = useLiveList({
    load: api.reviews,
    query: { result: selected.name },
    revision,
  });
  const [known, setKnown] = useState<number>();
  const [editor, setEditor] = useState(false);
  const v = history.loading || history.error ? undefined : latest(history.items);
  if (v !== undefined && v !== known) setKnown(v);

  return (
    <fieldset aria-busy={history.loading}>
      <legend>Рассмотрение результата · версия {selected.version}</legend>
      <Facts value={selected} />
      <Notice error={history.error} />
      {!history.error && (
        <>
          {history.loading ? (
            <TableSkeleton rows={3} cols={2} />
          ) : (
            <History title="История заключений по этой версии" items={history.items} />
          )}
          <div className="bar">
            {isAllowed && known !== undefined && (
              <Btn onClick={() => setEditor(true)}>
                {known ? "Исправить заключение" : "Рассмотреть результат"}
              </Btn>
            )}
            <Btn onClick={history.reload}>Перечитать заключения</Btn>
          </div>
          <Drawer
            open={editor}
            onClose={() => setEditor(false)}
            title={`Заключение · версия ${selected.version}`}
          >
            {known !== undefined && selected.name && (
              <ReviewEditor
                result={selected.name}
                resultVersion={selected.version}
                resultText={selected.resultText}
                version={known}
                isAllowed={isAllowed}
                reload={() => {
                  history.reload();
                  onSaved();
                }}
              />
            )}
          </Drawer>
        </>
      )}
    </fieldset>
  );
}
