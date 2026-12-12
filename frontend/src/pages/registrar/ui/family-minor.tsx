import { useState } from "react";

import { useAction } from "../../../shared/lib";
import { Confirm, Field, Notice } from "../../../shared/ui";
import { familyApi, useFamilyRequestId } from "./family-api";
import type { Patient } from "./types";

export function majorityDate(birthDate: string) {
  const year = Number(birthDate.slice(0, 4)) + 18;
  // Как в PostgreSQL: 29 февраля + 18 лет приходится на 28 февраля.
  return `${year.toString().padStart(4, "0")}-${birthDate.slice(5) === "02-29" ? "02-28" : birthDate.slice(5)}`;
}

export function MinorVerification({
  card,
  selected,
  onSave,
  onClose,
}: {
  card: Patient;
  selected?: Patient;
  onSave: (patient: Patient) => void;
  onClose: () => void;
}) {
  const [reference, setReference] = useState("");
  const action = useAction();
  const requestId = useFamilyRequestId();
  const changedBirth = selected && selected.birthDate !== card.birthDate;

  function save() {
    void action.run(async () => {
      const body = {
        resource: { ...card, etag: selected?.etag },
        verificationRef: reference.trim(),
      };
      const params = { ...body, requestId: requestId(body) };
      const result = selected?.name
        ? await familyApi.update(selected.name, params)
        : await familyApi.create(params);
      onSave(result);
    });
  }

  return (
    <Confirm
      open
      title={selected ? "Изменить детскую карту?" : "Создать детскую карту?"}
      danger={Boolean(changedBirth)}
      busy={action.busy}
      disabled={!reference.trim()}
      confirmLabel="Документы сверены, сохранить"
      onConfirm={save}
      onClose={onClose}
    >
      <p>
        <strong>{card.fullName}</strong> · {card.birthDate} ·{" "}
        {card.identityRef || "Документ не указан"}
      </p>
      {changedBirth && (
        <p role="alert">
          Дата рождения изменится с {selected.birthDate} на {card.birthDate}. Все действующие
          основания будут приостановлены. Потребуется новая сверка.
        </p>
      )}
      <p>
        Очно сверьте документы ребёнка и взрослого. Проверьте, что выбрана верная карта и нет
        дубликата. Эта проверка не даёт доступа к кабинету.
      </p>
      <Field
        label="Основание очной проверки карты"
        value={reference}
        onChange={setReference}
        required
        disabled={action.busy}
      />
      <Notice error={action.error} />
    </Confirm>
  );
}
