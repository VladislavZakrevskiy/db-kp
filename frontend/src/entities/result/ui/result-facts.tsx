import {Label} from "@gravity-ui/uikit";

import {fmt} from "../../../shared/lib/state";
import type {ClinicalResult, Review} from "../types";

export function ResultVersionLabel({
  version,
  latest = false,
}: {
  version: number;
  latest?: boolean;
}) {
  return (
    <Label theme={latest ? "success" : "normal"} size="s">
      {`Версия ${version}`}
    </Label>
  );
}

export function ResultFacts({value}: {value: ClinicalResult}) {
  return (
    <dl>
      <div>
        <dt>Версия</dt>
        <dd>{value.version ?? "—"}</dd>
      </div>

      <div>
        <dt>Автор</dt>
        <dd>{value.author ?? "—"}</dd>
      </div>

      <div>
        <dt>Внесено</dt>
        <dd>{fmt(value.enteredAt ?? undefined)}</dd>
      </div>

      <div>
        <dt>Проведено</dt>
        <dd>{fmt(value.performedAt ?? undefined)}</dd>
      </div>

      <div>
        <dt>Источник</dt>
        <dd>{value.source ?? "—"}</dd>
      </div>

      <div>
        <dt>Результат</dt>
        <dd>{value.resultText ?? "—"}</dd>
      </div>
      {value.correctionReason && (
        <div>
          <dt>Причина исправления</dt>
          <dd>{value.correctionReason}</dd>
        </div>
      )}
    </dl>
  );
}

export function ReviewFacts({value}: {value: Review}) {
  return (
    <dl>
      <div>
        <dt>Версия</dt>
        <dd>{value.version ?? "—"}</dd>
      </div>

      <div>
        <dt>Врач</dt>
        <dd>{value.doctor ?? "—"}</dd>
      </div>

      <div>
        <dt>Рассмотрено</dt>
        <dd>{fmt(value.reviewedAt ?? undefined)}</dd>
      </div>

      <div>
        <dt>Заключение</dt>
        <dd>{value.conclusion ?? "—"}</dd>
      </div>
      {value.correctionReason && (
        <div>
          <dt>Причина исправления</dt>
          <dd>{value.correctionReason}</dd>
        </div>
      )}
    </dl>
  );
}
