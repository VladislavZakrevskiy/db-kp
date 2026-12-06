import {Label} from "@gravity-ui/uikit";

import {fmt} from "../../../shared/lib/state";
import type {Referral} from "../types";

export function ReferralStatus({value}: {value: Referral}) {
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

export function ReferralFacts({value}: {value: Referral}) {
  return (
    <dl>
      <div>
        <dt>Ответственный врач</dt>
        <dd>{value.responsibleDoctor ?? "—"}</dd>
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
        <dt>Исследование</dt>
        <dd>{value.study ?? "—"}</dd>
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
