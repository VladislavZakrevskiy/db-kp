import { useState } from "react";
import { Checkbox, Dialog } from "@gravity-ui/uikit";
import { Link } from "@tanstack/react-router";

import { api } from "../../../shared/api";
import type { MisApiTypes } from "../../../shared/api/mis";
import { useLiveList } from "../../../features";
import { useAction, useDraft } from "../../../shared/lib";
import {
  Btn,
  Field,
  Notice,
  Pages,
  Panel,
  Select,
  Table,
} from "../../../shared/ui";
import styles from "../admin.module.css";

type TransferItem = MisApiTypes.components["schemas"]["v1TransferItem"] & {
  label?: string;
};

const kind = (name?: string) =>
  name?.startsWith("encounters/") ? "Приём" : "Направление";

const itemLabel = (item: TransferItem) =>
  item.label ??
  `${kind(item.name)} · технический идентификатор ${item.name ?? "—"}`;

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
    label: `${s.fullName} · ${s.specialty}${s.active ? "" : " (отключён)"}`,
  }));
  const doctorName = (name?: string) =>
    doctors.items.find((s) => s.name === name)?.fullName ??
    (name ? `технический идентификатор ${name}` : "не указан");

  const closeTransfer = () => {
    if (a.busy) return;
    select(undefined);
    patch({ newDoctor: "", reason: "" });
  };

  return (
    <Panel kicker="Ответственность" title="Передача работы">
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
        placeholder={d.closedEncounters ? "Выберите врача" : "Все врачи"}
        required={d.closedEncounters}
        value={d.doctor}
        onChange={(doctor) => {
          patch({ doctor });
          select(undefined);
        }}
        options={options}
      />
      {d.closedEncounters && !d.doctor && (
        <p role="status">
          Для поиска закрытых приёмов выберите текущего ответственного врача.
        </p>
      )}

      <Btn disabled={d.closedEncounters && !d.doctor} onClick={rows.reload}>
        Перечитать список передачи
      </Btn>

      <Notice
        error={rows.error || doctors.error}
        loading={rows.loading && rows.items.length > 0}
      />

      <Table
        cols={["Объект", "Текущий ответственный", "Специальность", "Действие"]}
        rows={rows.items.map((r: TransferItem) => [
          itemLabel(r),
          doctorName(r.responsibleDoctor),
          r.specialty || "—",
          <Btn
            ariaLabel={`Выбрать для передачи: ${kind(r.name)}, ${r.specialty || "специальность не указана"}`}
            onClick={() => {
              select(r);
              patch({ newDoctor: "", reason: "" });
              setConfirmed(false);
            }}
          >
            Выбрать для передачи
          </Btn>,
        ])}
        rowKey={(cells) => String(cells[0] ?? "")}
        loading={rows.loading}
        error={rows.error}
        empty="Объектов для передачи нет"
        emptyAction={{
          label: "Перечитать список передачи",
          onClick: rows.reload,
        }}
      />
      <Pages p={rows} />
      {confirmed && (
        <p className={styles.auditLink}>
          Передача записана в аудит.{" "}
          <Link to="/admin/$section" params={{ section: "audit" }}>
            Открыть аудит
          </Link>
        </p>
      )}
      <Dialog
        open={Boolean(selection)}
        onClose={closeTransfer}
        maxWidth="m"
        aria-label="Передача ответственности"
      >
        <Dialog.Header caption="Передача ответственности" />
        <Dialog.Body>
          {selection && (
            <>
              <p>Передаётся: {kind(selection.name)}.</p>
              <div className={styles.transferFacts}>
                <div>
                  <span>Текущий ответственный врач</span>
                  <b>{doctorName(selection.responsibleDoctor)}</b>
                </div>
                <div>
                  <span>Новый ответственный врач</span>
                  <b>
                    {d.newDoctor ? doctorName(d.newDoctor) : "выберите врача"}
                  </b>
                </div>
              </div>
              <h3>Переносится</h3>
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
                required
                label="Новый ответственный"
                value={d.newDoctor}
                onChange={(newDoctor) => patch({ newDoctor })}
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
              <Field
                required
                label="Организационная причина передачи"
                value={d.reason}
                onChange={(reason) => patch({ reason })}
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
      <Notice {...a} />
    </Panel>
  );
}
