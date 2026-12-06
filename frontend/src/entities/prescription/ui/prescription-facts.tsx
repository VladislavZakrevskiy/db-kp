import {Label} from "@gravity-ui/uikit";

import {fmt} from "../../../shared/lib/state";
import type {Prescription} from "../types";

export function PrescriptionStatus({value}: {value: Prescription}) {
  return value.cancelledAt ? (
    <Label theme="danger" size="s">
      Отменено
    </Label>
  ) : (
    <Label theme="info" size="s">
      Действует
    </Label>
  );
}

export function PrescriptionFacts({value}: {value: Prescription}) {
  return (
    <dl>
      <div>
        <dt>Автор</dt>
        <dd>{value.author ?? "—"}</dd>
      </div>

      <div>
        <dt>Создано</dt>
        <dd>{fmt(value.createdAt ?? undefined)}</dd>
      </div>

      <div>
        <dt>Назначение</dt>
        <dd>{value.text ?? "—"}</dd>
      </div>
      {value.cancelledAt && (
        <div>
          <dt>Отменено</dt>
          <dd>{fmt(value.cancelledAt)}</dd>
        </div>
      )}
      {value.cancelReason && (
        <div>
          <dt>Причина отмены</dt>
          <dd>{value.cancelReason}</dd>
        </div>
      )}
    </dl>
  );
}
