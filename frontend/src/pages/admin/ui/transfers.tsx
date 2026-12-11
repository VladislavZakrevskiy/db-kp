import { useState } from "react";

import {
  Button,
  Checkbox,
  Dialog,
  Select,
  Text,
  TextInput,
} from "@gravity-ui/uikit";
import { Link } from "@tanstack/react-router";

import { useLiveList } from "../../../features";
import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { useAction, useDraft } from "../../../shared/lib";
import styles from "../admin.module.css";
import { AdminCard, AdminNotice, AdminPagination, AdminTable } from "./admin-kit";

type TransferItem = MisApiTypes.components["schemas"]["v1TransferItem"] & {
  label?: string;
};

const kind = (name?: string) =>
  name?.startsWith("encounters/") ? "Приём" : "Направление";

const itemLabel = (item: TransferItem) =>
  item.label ?? (item.name ? kind(item.name) : "Объект без подписи");

export function Transfers({
  revision,
  onSaved,
}: {
  revision: number;
  onSaved: () => void;
}) {
  const doctors = useLiveList({
    load: api.staff,
    query: { role: "doctor" },
    revision,
  });
  const [d, patch] = useDraft({
    doctor: "",
    newDoctor: "",
    reason: "",
    closedEncounters: false,
  });
  const rows = useLiveList({
    load: api.transferItems,
    query:
      d.closedEncounters && !d.doctor
        ? null
        : { doctor: d.doctor, closedEncounters: d.closedEncounters },
    revision,
  });
  const [selection, select] = useState<TransferItem>();
  const [confirmed, setConfirmed] = useState(false);
  const a = useAction();
  const options = doctors.items.map((s) => ({
    value: s.name ?? "",
    content: `${s.fullName ?? "Без имени"} · ${s.specialty ?? "без специальности"}${s.active ? "" : " (отключён)"}`,
  }));
  const doctorName = (name?: string) =>
    doctors.items.find((s) => s.name === name)?.fullName ?? "Не указан";

  const closeTransfer = () => {
    if (a.busy) return;
    select(undefined);
    patch({ newDoctor: "", reason: "" });
  };

  return (
    <AdminCard kicker="Ответственность" title="Передача работы">
      <Checkbox
        checked={d.closedEncounters}
        onUpdate={(closedEncounters) => {
          patch({ closedEncounters, newDoctor: "", reason: "" });
          select(undefined);
        }}
        content="Закрытые приёмы для исправления протокола"
      />

      <Select
        label="Текущий ответственный врач"
        aria-label="Текущий ответственный врач"
        placeholder={d.closedEncounters ? "Выберите врача" : "Все врачи"}
        value={d.doctor ? [d.doctor] : []}
        onUpdate={(value) => {
          patch({ doctor: value[0] ?? "" });
          select(undefined);
        }}
        options={options}
      />
      {d.closedEncounters && !d.doctor && (
        <Text as="p" variant="body-1" role="status">
          Для поиска закрытых приёмов выберите текущего ответственного врача.
        </Text>
      )}

      <div className={styles.toolbar}>
        <Button
          view="outlined"
          disabled={d.closedEncounters && !d.doctor}
          onClick={rows.reload}
        >
          Перечитать список передачи
        </Button>
      </div>

      <AdminTable
        data={rows.items}
        columns={[
          {
            id: "object",
            name: "Объект",
            template: (r: TransferItem) => itemLabel(r),
          },
          {
            id: "responsibleDoctor",
            name: "Текущий ответственный",
            template: (r: TransferItem) => doctorName(r.responsibleDoctor),
          },
          {
            id: "specialty",
            name: "Специальность",
            template: (r: TransferItem) => r.specialty || "—",
          },
          {
            id: "actions",
            name: "Действие",
            template: (r: TransferItem) => (
              <Button
                view="outlined"
                size="s"
                aria-label={`Выбрать для передачи: ${kind(r.name)}, ${r.specialty || "специальность не указана"}`}
                onClick={() => {
                  select(r);
                  patch({ newDoctor: "", reason: "" });
                  setConfirmed(false);
                }}
              >
                Выбрать для передачи
              </Button>
            ),
          },
        ]}
        getRowId={(r) => r.name ?? itemLabel(r)}
        loading={rows.loading}
        error={rows.error || doctors.error}
        emptyMessage="Объектов для передачи нет"
        emptyAction={{
          label: "Перечитать список передачи",
          onClick: rows.reload,
        }}
      />
      <AdminPagination p={rows} />

      {confirmed && (
        <Text as="p" variant="body-1" className={styles.auditLink}>
          Передача записана в аудит.{" "}
          <Link to="/admin/$section" params={{ section: "audit" }}>
            Открыть аудит
          </Link>
        </Text>
      )}

      <Dialog
        open={Boolean(selection)}
        onClose={closeTransfer}
        maxWidth="m"
        aria-label="Передача ответственности"
      >
        <Dialog.Header caption="Передача ответственности" as="h2" />
        <Dialog.Body>
          {selection && (
            <>
              <p>Передаётся: {kind(selection.name)}.</p>
              <dl className={styles.transferFacts}>
                <div>
                  <dt>
                    <Text variant="caption-2" color="secondary">
                      Текущий ответственный врач
                    </Text>
                  </dt>
                  <dd>
                    <Text variant="body-2">
                      {doctorName(selection.responsibleDoctor)}
                    </Text>
                  </dd>
                </div>
                <div>
                  <dt>
                    <Text variant="caption-2" color="secondary">
                      Новый ответственный врач
                    </Text>
                  </dt>
                  <dd>
                    <Text variant="body-2">
                      {d.newDoctor ? doctorName(d.newDoctor) : "выберите врача"}
                    </Text>
                  </dd>
                </div>
              </dl>
              <Text as="h3" variant="subheader-3">
                Переносится
              </Text>
              <ul>
                <li>
                  {itemLabel(selection)}
                  {selection.specialty ? ` · ${selection.specialty}` : ""}
                </li>
              </ul>
              <p>
                Ответственность переходит вместе с действующими направлениями;
                исходное авторство сохраняется.
              </p>
              <Select
                label="Новый ответственный"
                aria-label="Новый ответственный"
                placeholder="Выберите врача"
                value={d.newDoctor ? [d.newDoctor] : []}
                onUpdate={(value) => patch({ newDoctor: value[0] ?? "" })}
                options={options.filter((o) =>
                  doctors.items.some(
                    (s) =>
                      s.name === o.value &&
                      s.name !== selection.responsibleDoctor &&
                      s.active &&
                      s.specialty === selection.specialty,
                  ),
                )}
              />
              <TextInput
                label="Организационная причина передачи"
                value={d.reason}
                controlProps={{ required: true }}
                onUpdate={(reason) => patch({ reason })}
              />
              {a.error && <p role="alert">{a.error}</p>}
            </>
          )}
        </Dialog.Body>

        <Dialog.Footer
          preset="default"
          textButtonApply="Передать ответственность"
          textButtonCancel="Отмена"
          loading={a.busy}
          propsButtonApply={{
            disabled: a.busy || !d.newDoctor || !d.reason.trim(),
          }}
          propsButtonCancel={{ disabled: a.busy }}
          onClickButtonCancel={closeTransfer}
          onClickButtonApply={() =>
            a.run(async () => {
              if (!selection?.name || !d.newDoctor) return;
              const cmd = selection.name.startsWith("encounters/")
                ? api.transferEncounter
                : api.transferReferral;
              const r = await cmd(selection.name, {
                oldDoctor: selection.responsibleDoctor,
                newDoctor: d.newDoctor,
                etag: selection.etag,
                reason: d.reason,
              });

              select(undefined);
              patch({ newDoctor: "", reason: "" });
              setConfirmed(true);
              rows.reload();
              onSaved();
              a.setNote(
                `Передача подтверждена. Новый ответственный: ${doctorName(r.responsibleDoctor)}.`,
              );
            })
          }
        />
      </Dialog>
      <AdminNotice error={a.error} note={a.note} loading={a.busy} />
    </AdminCard>
  );
}
