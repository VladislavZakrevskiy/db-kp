import { useRef, useState } from "react";
import { Button, Checkbox, Select, Text, TextArea } from "@gravity-ui/uikit";
import { Link } from "@tanstack/react-router";
import type { Staff } from "../../../entities/staff";
import { useLiveList } from "../../../shared/lib/live";
import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { useAction, useDraft } from "../../../shared/lib";
import styles from "../admin.module.css";
import {
  AdminNotice,
  AdminPagination,
  AdminTable,
  Editor,
  Section,
} from "./admin-kit";
import { useReadOnly } from "./use-read-only";

type TransferItem = MisApiTypes.components["schemas"]["v1TransferItem"] & { label?: string };
const kind = (name?: string) => (name?.startsWith("encounters/") ? "Приём" : "Направление");
function objectLabel(item: TransferItem) {
  return item.label || (item.name ? `${kind(item.name)} · ${item.name}` : "Объект без подписи");
}

export function Transfers({
  revision,
  onSaved,
  staff,
  error,
  directoryLoading,
}: {
  revision: number;
  onSaved: () => void;
  staff: Staff[];
  error?: string;
  directoryLoading: boolean;
}) {
  const readOnly = useReadOnly();
  const [d, patch] = useDraft({ doctor: "", closedEncounters: false });
  const [selection, select] = useState<TransferItem>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const reload = useRef<HTMLButtonElement>(null);
  const needsDoctor = d.closedEncounters && !d.doctor;
  const rows = useLiveList({
    load: api.transferItems,
    query: needsDoctor ? null : { doctor: d.doctor, closedEncounters: d.closedEncounters },
    revision,
  });
  const doctors = staff.filter((s) => s.role === "doctor");
  const doctorOption = (s: Staff) => ({
    value: s.name ?? "",
    content: `${s.fullName ?? "Без имени"} · ${s.specialty || "без специальности"}${s.active ? "" : " (отключён)"}`,
  });
  const options = doctors.map(doctorOption);
  const doctorName = (name?: string) =>
    doctors.find((s) => s.name === name)?.fullName ?? "Не указан";
  const split = selection && !readOnly;
  const open = (item: TransferItem) => {
    select(item);
    setNote("");
  };
  const close = () => {
    select(undefined);
    reload.current?.focus();
  };
  const buttonTitle = (r: TransferItem) =>
    `Выбрать для передачи: ${kind(r.name)}, ${r.specialty || "специальность не указана"}, ${r.name}`;
  return (
    <Section title="Передача работы" editable count={rows.total}>
      <div className={styles.toolbar}>
        <Select
          className={styles.search}
          size="l"
          filterable
          hasClear
          disabled={busy || directoryLoading}
          aria-label="Текущий ответственный врач"
          placeholder={d.closedEncounters ? "Выберите врача" : "Все врачи"}
          value={d.doctor ? [d.doctor] : []}
          options={options}
          onUpdate={([doctor]) => {
            patch({ doctor: doctor ?? "" });
            select(undefined);
          }}
        />
        <Checkbox
          checked={d.closedEncounters}
          disabled={busy}
          onUpdate={(closedEncounters) => {
            patch({ closedEncounters });
            select(undefined);
          }}
          content="Закрытые приёмы для исправления протокола"
        />
        <Button ref={reload} size="l" disabled={needsDoctor || busy} onClick={onSaved}>
          Перечитать список передачи
        </Button>
      </div>
      {note && (
        <div role="status">
          {note}{" "}
          <Link to="/admin/$section" params={{ section: "audit" }}>
            Открыть аудит
          </Link>
        </div>
      )}
      {needsDoctor ? (
        <Text role="status">
          Для поиска закрытых приёмов выберите текущего ответственного врача.
        </Text>
      ) : (
        <div className={split ? styles.split : undefined}>
          <div>
            <AdminTable<TransferItem>
              data={rows.items}
              loading={rows.loading || directoryLoading}
              error={rows.error || error}
              getRowId={(r) => r.name ?? objectLabel(r)}
              emptyMessage="Объектов для передачи нет"
              compact={
                split
                  ? (r) => (
                      <button
                        className={styles.entry}
                        disabled={busy}
                        aria-pressed={selection.name === r.name}
                        aria-label={buttonTitle(r)}
                        onClick={() => open(r)}
                      >
                        <span>
                          <b>{objectLabel(r)}</b>
                          <small>
                            {doctorName(r.responsibleDoctor)} · {r.specialty || "—"}
                          </small>
                        </span>
                      </button>
                    )
                  : undefined
              }
              columns={[
                { id: "object", name: "Объект", template: objectLabel },
                {
                  id: "responsibleDoctor",
                  name: "Текущий ответственный",
                  template: (r) => doctorName(r.responsibleDoctor),
                },
                { id: "specialty", name: "Специальность", template: (r) => r.specialty || "—" },
                ...(readOnly
                  ? []
                  : [
                      {
                        id: "actions",
                        name: "Действие",
                        template: (r: TransferItem) => (
                          <Button aria-label={buttonTitle(r)} onClick={() => open(r)}>
                            Выбрать для передачи
                          </Button>
                        ),
                      },
                    ]),
              ]}
            />
            <AdminPagination p={rows} />
          </div>
          {split && (
            <TransferEditor
              key={selection.name}
              item={selection}
              current={doctorName(selection.responsibleDoctor)}
              options={doctors
                .filter(
                  (s) =>
                    s.active &&
                    s.name !== selection.responsibleDoctor &&
                    s.specialty === selection.specialty,
                )
                .map(doctorOption)}
              close={close}
              setBusy={setBusy}
              saved={(name) => {
                setNote(`Передача подтверждена. Новый ответственный: ${doctorName(name)}.`);
                close();
                onSaved();
              }}
            />
          )}
        </div>
      )}
    </Section>
  );
}

function TransferEditor({
  item,
  current,
  options,
  close,
  setBusy,
  saved,
}: {
  item: TransferItem;
  current: string;
  options: { value: string; content: string }[];
  close: () => void;
  setBusy: (busy: boolean) => void;
  saved: (name?: string) => void;
}) {
  const [d, patch] = useDraft({ newDoctor: "", reason: "" });
  const action = useAction();
  const valid = options.some((o) => o.value === d.newDoctor) && Boolean(d.reason.trim());
  return (
    <Editor title="Передача ответственности" busy={action.busy} onClose={close}>
      <div>
        Передаётся: {kind(item.name)}. {item.specialty}
        <br />
        <Text color="secondary">{item.label || `Технический идентификатор: ${item.name}`}</Text>
      </div>
      <div>
        <Text color="secondary">Текущий ответственный врач</Text>
        <br />
        {current}
      </div>
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          const name = item.name;
          if (!valid || !name || action.busy) return;
          setBusy(true);
          action.run(async () => {
            try {
              const cmd = name.startsWith("encounters/")
                ? api.transferEncounter
                : api.transferReferral;
              const result = await cmd(name, {
                oldDoctor: item.responsibleDoctor,
                newDoctor: d.newDoctor,
                etag: item.etag,
                reason: d.reason,
              });
              saved(result.responsibleDoctor);
            } finally {
              setBusy(false);
            }
          });
        }}
      >
        <label>
          Новый ответственный врач
          <Select
            width="max"
            size="l"
            filterable
            aria-label="Новый ответственный"
            placeholder="Выберите врача"
            value={d.newDoctor ? [d.newDoctor] : []}
            onUpdate={([newDoctor]) => patch({ newDoctor })}
            options={options}
          />
        </label>
        {!options.length && (
          <Text role="status">Нет других действующих врачей этой специальности.</Text>
        )}
        <label>
          Организационная причина передачи
          <TextArea
            rows={3}
            size="l"
            value={d.reason}
            controlProps={{ required: true }}
            onUpdate={(reason) => patch({ reason })}
          />
        </label>
        <Text color="secondary">
          Ответственность переходит вместе с действующими направлениями; исходное авторство
          сохраняется.
        </Text>
        <AdminNotice error={action.error} />
        <div className={styles.toolbar}>
          <Button view="action" type="submit" size="l" loading={action.busy} disabled={!valid}>
            Передать ответственность
          </Button>
          <Button size="l" disabled={action.busy} onClick={close}>
            Отмена
          </Button>
        </div>
      </form>
    </Editor>
  );
}
