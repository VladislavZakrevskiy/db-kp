import { useState } from "react";

import {
  Alert,
  Button,
  Dialog,
  Label,
  Select,
  Text,
  TextInput,
} from "@gravity-ui/uikit";

import type { Staff } from "../../../entities/staff";
import { staffCommands, useLiveList } from "../../../features";
import { api } from "../../../shared/api";
import { useAction, useDraft } from "../../../shared/lib";
import styles from "../admin.module.css";
import {
  AdminCard,
  AdminConfirm,
  AdminNotice,
  AdminPagination,
  AdminTable,
} from "./admin-kit";

const ROLES = [
  { value: "registrar", label: "Регистратор" },
  { value: "doctor", label: "Врач" },
  { value: "admin", label: "Администратор" },
];

const BLANK = {
  fullName: "",
  login: "",
  password: "",
  role: "doctor",
  specialty: "",
};

export type StaffProps = {
  revision: number;
  onSaved: () => void;
  selectedStaff?: Staff;
  onSelectStaff: (staff: Staff | null) => void;
};

export function Staff({
  revision,
  onSaved,
  selectedStaff,
  onSelectStaff,
}: StaffProps) {
  const staff = useLiveList({ load: api.staff, query: {}, revision });
  const row = selectedStaff;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [d, patch] = useDraft(BLANK);
  const a = useAction();

  const fillDraft = (s?: Staff) => {
    onSelectStaff(s ?? null);
    patch(
      s
        ? {
            fullName: s.fullName ?? "",
            login: s.login ?? "",
            password: "",
            role: s.role ?? "doctor",
            specialty: s.specialty ?? "",
          }
        : BLANK,
    );
  };

  const openStaff = (s?: Staff) => {
    fillDraft(s);
    setDrawerOpen(true);
  };

  const closeStaff = () => {
    setDrawerOpen(false);
    setConfirmDisable(false);
    fillDraft();
  };

  const handleReload = () => {
    staff.reload();
    onSaved();
  };

  return (
    <AdminCard kicker="Учётные записи" title="Сотрудники">
      <div className={styles.toolbar}>
        <Button view="action" onClick={() => openStaff()}>
          Новый сотрудник
        </Button>
        <Button view="outlined" onClick={handleReload}>
          Перечитать сотрудников
        </Button>
      </div>

      <AdminTable
        data={staff.items}
        columns={[
          {
            id: "fullName",
            name: "Сотрудник",
            template: (s) => s.fullName ?? "Без имени",
          },
          { id: "login", name: "Логин", template: (s) => s.login ?? "—" },
          {
            id: "role",
            name: "Роль",
            template: (s) =>
              ROLES.find((r) => r.value === s.role)?.label ?? "Роль не указана",
          },
          {
            id: "specialty",
            name: "Специальность",
            template: (s) => s.specialty || "—",
          },
          {
            id: "active",
            name: "Доступ",
            template: (s) => (
              <Label theme={s.active ? "success" : "danger"}>
                {s.active ? "Действует" : "Отключён"}
              </Label>
            ),
          },
          {
            id: "actions",
            name: "Действие",
            template: (s) => (
              <Button
                view="outlined"
                size="s"
                aria-label={`Выбрать сотрудника: ${s.fullName ?? ""}`}
                onClick={() => openStaff(s)}
              >
                Открыть
              </Button>
            ),
          },
        ]}
        getRowId={(s) => s.name ?? s.login ?? ""}
        loading={staff.loading}
        error={staff.error}
        emptyMessage="Сотрудников пока нет"
        emptyAction={{
          label: "Перечитать сотрудников",
          onClick: handleReload,
        }}
      />
      <AdminPagination p={staff} />

      <Dialog
        open={drawerOpen}
        onClose={closeStaff}
        maxWidth="m"
        aria-label={row ? "Изменение сотрудника" : "Новый сотрудник"}
      >
        <Dialog.Header
          as="h2"
          caption={row ? "Изменение сотрудника" : "Новый сотрудник"}
        />
        <Dialog.Body>
          <form
            className={styles.form}
            onSubmit={(event) => {
              event.preventDefault();
              a.run(async () => {
                const resource = {
                  fullName: d.fullName,
                  login: d.login,
                  role: d.role,
                  specialty: d.role === "doctor" ? d.specialty : "",
                  active: row ? row.active : true,
                };
                const rowName = row?.name;
                if (row && !rowName) return;
                const r =
                  row && rowName
                    ? await api.updateStaff(rowName, {
                        resource: { ...resource, etag: row.etag },
                      })
                    : await staffCommands.create({
                        resource,
                        password: d.password,
                      });

                fillDraft(r);
                handleReload();
                a.setNote("Сотрудник сохранён.");
              });
            }}
          >
            <TextInput
              label="ФИО сотрудника"
              value={d.fullName}
              controlProps={{ required: true }}
              onUpdate={(fullName) => patch({ fullName })}
            />
            <TextInput
              label="Логин сотрудника"
              value={d.login}
              controlProps={{ required: true }}
              onUpdate={(login) => patch({ login })}
            />
            {!row && (
              <TextInput
                type="password"
                autoComplete="new-password"
                label="Начальный пароль"
                value={d.password}
                controlProps={{ required: true }}
                onUpdate={(password) => patch({ password })}
              />
            )}
            <Select
              label="Роль"
              aria-label="Роль"
              value={[d.role]}
              options={ROLES.map((r) => ({ value: r.value, content: r.label }))}
              onUpdate={(value) => patch({ role: value[0] ?? "doctor" })}
            />
            {d.role === "doctor" && (
              <TextInput
                label="Специальность"
                value={d.specialty}
                controlProps={{ required: true }}
                onUpdate={(specialty) => patch({ specialty })}
              />
            )}
            <div className={styles.actions}>
              <Button type="submit" view="action" loading={a.busy}>
                {row ? "Сохранить сотрудника" : "Создать сотрудника"}
              </Button>
              {row && (
                <Button view="outlined" onClick={() => openStaff()}>
                  Новая учётная запись
                </Button>
              )}
            </div>
          </form>

          {row?.active && (
            <div className={styles.dangerZone} role="group" aria-label="Опасная зона">
              <Text as="h3" variant="subheader-3">
                Опасная зона
              </Text>
              <Text as="p" variant="body-1" color="secondary">
                Отключение действует со следующего запроса сотрудника. Включение
                возможно только через администратора БД — в интерфейсе обратного
                действия нет.
              </Text>
              <Button
                view="outlined-danger"
                disabled={a.busy}
                aria-label={`Отключить сотрудника: ${row.fullName ?? ""}`}
                onClick={() => setConfirmDisable(true)}
              >
                Отключить сотрудника
              </Button>
            </div>
          )}

          <AdminNotice error={a.error} note={a.note} loading={a.busy} />
        </Dialog.Body>
      </Dialog>

      <AdminConfirm
        open={confirmDisable}
        title="Отключить доступ сотруднику?"
        confirmLabel="Отключить сотрудника"
        busy={a.busy}
        onClose={() => setConfirmDisable(false)}
        onConfirm={() =>
          a.run(async () => {
            const name = row?.name;
            if (!name || !row) return;
            const etag = row.etag;
            const r = await api.disable(name, { etag });
            fillDraft(r);
            handleReload();
            setConfirmDisable(false);
            a.setNote(
              "Доступ отключён. Следующий запрос сотрудника будет отклонён, авторство сохранится. Включение возможно только через администратора БД.",
            );
          })
        }
      >
        <p>
          Сотрудник {row?.fullName} потеряет доступ со следующего запроса —
          сразу и без предупреждения.
        </p>
        <p>
          Авторство и возможность передачи незавершённой работы сохранятся.
          Включение возможно только через администратора БД.
        </p>
        {a.error && <Alert theme="danger" view="outlined" message={a.error} />}
      </AdminConfirm>
    </AdminCard>
  );
}
