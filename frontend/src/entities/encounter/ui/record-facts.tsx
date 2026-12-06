import {fmt} from "../../../shared/lib/state";
import type {ClinicalRecord} from "../types";

export function RecordFacts({value}: {value: ClinicalRecord}) {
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
        <dt>Создано</dt>
        <dd>{fmt(value.createdAt ?? undefined)}</dd>
      </div>

      <div>
        <dt>Жалобы</dt>
        <dd>{value.complaints ?? "—"}</dd>
      </div>

      <div>
        <dt>Анамнез</dt>
        <dd>{value.history ?? "—"}</dd>
      </div>

      <div>
        <dt>Осмотр</dt>
        <dd>{value.examination ?? "—"}</dd>
      </div>

      <div>
        <dt>Диагноз</dt>
        <dd>{value.diagnosis ?? "—"}</dd>
      </div>

      <div>
        <dt>Рекомендации</dt>
        <dd>{value.recommendations ?? "—"}</dd>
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
