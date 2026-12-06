import {Label} from "@gravity-ui/uikit";

import {fmt} from "../../../shared/lib/state";
import type {Encounter} from "../types";

export function EncounterStatus({value}: {value: Encounter}) {
  return value.closedAt ? (
    <Label theme="success" size="s">
      Завершён
    </Label>
  ) : (
    <Label theme="info" size="s">
      Открыт
    </Label>
  );
}

export function EncounterFacts({value}: {value: Encounter}) {
  return (
    <dl>
      <div>
        <dt>Пациент</dt>
        <dd>{value.patient ?? "—"}</dd>
      </div>

      <div>
        <dt>Ответственный врач</dt>
        <dd>{value.responsibleDoctor ?? "—"}</dd>
      </div>

      <div>
        <dt>Начат</dt>
        <dd>{fmt(value.openedAt ?? undefined)}</dd>
      </div>

      <div>
        <dt>Завершён</dt>
        <dd>{fmt(value.closedAt ?? undefined)}</dd>
      </div>
    </dl>
  );
}
