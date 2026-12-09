import { useState } from "react";
import type { Staff } from "../../../entities/staff";
import { api } from "../../../shared/api";
import { staffCommands, useLiveList } from "../../../features";
import { useAction, useDraft } from "../../../shared/lib";
import {
  Btn,
  Confirm,
  Drawer,
  Field,
  Form,
  Notice,
  Pages,
  Panel,
  Select,
  Table,
} from "../../../shared/ui";
import styles from "../admin.module.css";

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
    <Panel kicker="Учётные записи" title="Сотрудники">
      <div className={styles.toolbar}>
        <Btn onClick={() => openStaff()}>Новый сотрудник</Btn>
        <Btn onClick={handleReload}>Перечитать сотрудников</Btn>
      </div>

      <Notice
        error={staff.error}
        loading={staff.loading && staff.items.length > 0}
      />

      <Table
        cols={[
          "Сотрудник",
          "Логин",
          "Роль",
          "Специальность",
          "Доступ",
          "Действие",
        ]}
        rows={staff.items.map((s) => [
          s.fullName,
          s.login,
          ROLES.find((r) => r.value === s.role)?.label,
          s.specialty || "—",
          s.active ? "Действует" : "Отключён",
          <Btn
            ariaLabel={`Выбрать сотрудника: ${s.fullName}`}
            onClick={() => openStaff(s)}
          >
            Открыть
          </Btn>,
        ])}
        rowKey={(cells) => String(cells[0] ?? "")}
        loading={staff.loading}
        error={staff.error}
        empty="Сотрудников пока нет"
        emptyAction={{
          label: "Перечитать сотрудников",
          onClick: handleReload,
        }}
      />
      <Pages p={staff} />
      <Drawer
        open={drawerOpen}
        onClose={closeStaff}
        title={row ? "Изменение сотрудника" : "Новый сотрудник"}
        footer={<Btn onClick={closeStaff}>Закрыть</Btn>}
      >
        <Form
          onSubmit={() =>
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
            })
          }
        >
          <div className="grid">
            <Field
              label="ФИО сотрудника"
              required
              value={d.fullName}
              onChange={(fullName) => patch({ fullName })}
            />
            <Field
              label="Логин сотрудника"
              required
              value={d.login}
              onChange={(login) => patch({ login })}
            />
            {!row && (
              <Field
                type="password"
                autoComplete="new-password"
                label="Начальный пароль"
                required
                value={d.password}
                onChange={(password) => patch({ password })}
              />
            )}
            <Select
              label="Роль"
              required
              value={d.role}
              onChange={(role) => patch({ role })}
              options={ROLES}
            />
            {d.role === "doctor" && (
              <Field
                label="Специальность"
                required
                value={d.specialty}
                onChange={(specialty) => patch({ specialty })}
              />
            )}
          </div>
          <div className="actions">
            <Btn primary submit disabled={a.busy}>
              {row ? "Сохранить сотрудника" : "Создать сотрудника"}
            </Btn>
            {row && (
              <Btn onClick={() => openStaff()}>Новая учётная запись</Btn>
            )}
          </div>
        </Form>
        {row?.active && (
          <div className={styles.dangerZone} role="group" aria-label="Опасная зона">
            <h3>Опасная зона</h3>
            <p>
              Отключение действует со следующего запроса сотрудника. Включение
              возможно только через администратора БД — в интерфейсе обратного
              действия нет.
            </p>
            <Btn
              disabled={a.busy}
              ariaLabel={`Отключить сотрудника: ${row.fullName}`}
              onClick={() => setConfirmDisable(true)}
            >
              Отключить сотрудника
            </Btn>
          </div>
        )}
        <Notice {...a} />
      </Drawer>

      <Confirm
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
        {a.error && <p role="alert">{a.error}</p>}
      </Confirm>
    </Panel>
  );
}
