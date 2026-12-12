import { useRef, useState } from "react";
import { ArrowRotateRight, ChevronRight, Magnifier, Plus } from "@gravity-ui/icons";
import { Alert, Button, Icon, Label, Select, Text, TextInput } from "@gravity-ui/uikit";
import type { Staff as Employee } from "../../../entities/staff";
import { staffCommands } from "../../../features";
import { api } from "../../../shared/api";
import { useAction, useDraft } from "../../../shared/lib";
import styles from "../admin.module.css";
import {
  AdminConfirm,
  AdminNotice,
  AdminPagination,
  AdminTable,
  Editor,
  Section,
} from "./admin-kit";
import { useReadOnly } from "./use-read-only";

const ROLES = [
  { value: "registrar", content: "Регистратор" },
  { value: "doctor", content: "Врач" },
  { value: "admin", content: "Администратор" },
];
const ACCESS = [
  { value: "all", content: "Любой доступ" },
  { value: "active", content: "Действует" },
  { value: "disabled", content: "Отключён" },
];
const roleTitle = (s: Employee) =>
  ROLES.find((r) => r.value === s.role)?.content ?? "Роль не указана";
const status = (s: Employee) => (
  <Label size="s" theme={s.active ? "success" : "normal"}>
    {s.active ? "Действует" : "Отключён"}
  </Label>
);
const PAGE_SIZE = 25;

export function Staff({
  staff,
  loading,
  error,
  onSaved,
  selectedStaff: row,
  onSelectStaff,
}: {
  staff: Employee[];
  loading: boolean;
  error?: string;
  onSaved: () => void;
  selectedStaff?: Employee;
  onSelectStaff: (s: Employee | null) => void;
}) {
  const readOnly = useReadOnly();
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState("");
  const [role, setRole] = useState("all");
  const [access, setAccess] = useState("all");
  const [current, setPage] = useState(1);
  const [note, setNote] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const query = search.trim().toLowerCase();
  const filtered = staff.filter(
    (s) =>
      (role === "all" || s.role === role) &&
      (access === "all" || Boolean(s.active) === (access === "active")) &&
      (!query || [s.fullName, s.login, s.specialty].some((v) => v?.toLowerCase().includes(query))),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(current, pages);
  const open = (s?: Employee) => {
    setNote("");
    onSelectStaff(s ?? null);
    setEditing(true);
  };
  const close = () => {
    setEditing(false);
    onSelectStaff(null);
    searchRef.current?.focus();
  };
  const split = editing && !readOnly;
  const entry = (s: Employee) => {
    const details = (
      <>
        <span>
          <b>{s.fullName || "Без имени"}</b>
          <small>{[roleTitle(s), s.specialty, s.login].filter(Boolean).join(" · ")}</small>
        </span>
        {status(s)}
      </>
    );
    return readOnly ? (
      <div className={styles.entry}>{details}</div>
    ) : (
      <button
        className={styles.entry}
        disabled={busy}
        aria-pressed={row?.name === s.name}
        aria-label={`Выбрать сотрудника: ${s.fullName}`}
        onClick={() => open(s)}
      >
        {details}
      </button>
    );
  };
  return (
    <Section
      title="Сотрудники"
      editable
      count={loading || error ? undefined : filtered.length}
      actions={
        !readOnly && (
          <Button size="l" view="action" disabled={busy} onClick={() => open()}>
            <Icon data={Plus} />
            Новый сотрудник
          </Button>
        )
      }
    >
      <div className={styles.toolbar}>
        <TextInput
          className={styles.search}
          controlRef={searchRef}
          size="l"
          hasClear
          startContent={<Icon data={Magnifier} />}
          placeholder="Фамилия, логин или специальность"
          controlProps={{ "aria-label": "Поиск сотрудников" }}
          value={search}
          onUpdate={(v) => {
            setSearch(v);
            setPage(1);
          }}
        />
        <Select
          size="l"
          aria-label="Фильтр по роли"
          value={[role]}
          options={[{ value: "all", content: "Все роли" }, ...ROLES]}
          onUpdate={([v]) => {
            setRole(v ?? "all");
            setPage(1);
          }}
        />
        <Select
          size="l"
          aria-label="Фильтр по доступу"
          value={[access]}
          options={ACCESS}
          onUpdate={([v]) => {
            setAccess(v ?? "all");
            setPage(1);
          }}
        />
        <Button
          size="l"
          view="flat-secondary"
          aria-label="Перечитать сотрудников"
          title="Перечитать сотрудников"
          onClick={onSaved}
        >
          <Icon data={ArrowRotateRight} />
        </Button>
      </div>
      <AdminNotice note={note} />
      <div className={split ? styles.split : undefined}>
        <div>
          <AdminTable
            data={filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
            compact={split || readOnly ? entry : undefined}
            getRowId={(s) => s.name ?? s.login ?? ""}
            loading={loading}
            error={error}
            emptyMessage={staff.length ? "Нет совпадений" : "Сотрудников пока нет"}
            emptyAction={
              staff.length
                ? {
                    label: "Сбросить фильтры",
                    onClick: () => {
                      setSearch("");
                      setRole("all");
                      setAccess("all");
                      setPage(1);
                    },
                  }
                : undefined
            }
            columns={[
              {
                id: "fullName",
                name: "Сотрудник",
                template: (s) => (
                  <button className={styles.name} onClick={() => open(s)}>
                    {s.fullName || "Без имени"}
                  </button>
                ),
              },
              { id: "login", name: "Логин", template: (s) => s.login || "—" },
              { id: "role", name: "Роль", template: roleTitle },
              { id: "specialty", name: "Специальность", template: (s) => s.specialty || "—" },
              { id: "active", name: "Доступ", template: status },
              {
                id: "actions",
                name: "",
                align: "end",
                template: (s) => (
                  <Button
                    view="flat-secondary"
                    aria-label={`Выбрать сотрудника: ${s.fullName}`}
                    onClick={() => open(s)}
                  >
                    <Icon data={ChevronRight} />
                  </Button>
                ),
              },
            ]}
          />
          <AdminPagination
            p={{
              page,
              total: filtered.length,
              totalPages: pages,
              hasNext: page < pages,
              next: () => setPage(page + 1),
              prev: () => setPage(page - 1),
              first: () => setPage(1),
            }}
          />
        </div>
        {split && (
          <StaffEditor
            key={row?.name ?? "new"}
            row={row}
            close={close}
            busy={busy}
            setBusy={setBusy}
            saved={(message) => {
              setNote(message);
              close();
              onSaved();
            }}
          />
        )}
      </div>
    </Section>
  );
}

function StaffEditor({
  row,
  close,
  busy,
  setBusy,
  saved,
}: {
  row?: Employee;
  close: () => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
  saved: (message: string) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [d, patch] = useDraft({
    fullName: row?.fullName ?? "",
    login: row?.login ?? "",
    password: "",
    role: row?.role ?? "doctor",
    specialty: row?.specialty ?? "",
  });
  const action = useAction();
  const submit = (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    action.run(async () => {
      try {
        await operation();
      } finally {
        setBusy(false);
      }
    });
  };
  return (
    <Editor
      title={row ? "Изменение сотрудника" : "Новый сотрудник"}
      onClose={close}
      busy={busy || confirm}
    >
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          submit(async () => {
            const resource = {
              fullName: d.fullName,
              login: d.login,
              role: d.role,
              specialty: d.role === "doctor" ? d.specialty : "",
              active: row ? row.active : true,
            };
            if (row) {
              if (!row.name) return;
              await api.updateStaff(row.name, { resource: { ...resource, etag: row.etag } });
            } else await staffCommands.create({ resource, password: d.password });
            saved("Сотрудник сохранён.");
          });
        }}
      >
        <label>
          ФИО сотрудника
          <TextInput
            size="l"
            value={d.fullName}
            controlProps={{ required: true }}
            onUpdate={(fullName) => patch({ fullName })}
          />
        </label>
        <label>
          Логин сотрудника
          <TextInput
            size="l"
            value={d.login}
            controlProps={{ required: true }}
            onUpdate={(login) => patch({ login })}
          />
        </label>
        {!row && (
          <label>
            Начальный пароль
            <TextInput
              type="password"
              size="l"
              autoComplete="new-password"
              value={d.password}
              controlProps={{ required: true }}
              onUpdate={(password) => patch({ password })}
            />
          </label>
        )}
        <label>
          Роль
          <Select
            aria-label="Роль"
            width="max"
            size="l"
            value={[d.role]}
            options={ROLES}
            onUpdate={([role]) => patch({ role: role ?? "doctor" })}
          />
        </label>
        {d.role === "doctor" && (
          <label>
            Специальность
            <TextInput
              size="l"
              value={d.specialty}
              controlProps={{ required: true }}
              onUpdate={(specialty) => patch({ specialty })}
            />
          </label>
        )}
        {!confirm && <AdminNotice error={action.error} />}
        <div className={styles.toolbar}>
          <Button size="l" type="submit" view="action" loading={busy}>
            {row ? "Сохранить сотрудника" : "Создать сотрудника"}
          </Button>
          <Button size="l" onClick={close} disabled={busy}>
            Отмена
          </Button>
        </div>
      </form>
      {row?.active && (
        <div className={styles.dangerZone}>
          <Text color="secondary">
            После отключения вернуть доступ сможет только администратор БД.
          </Text>
          <Button
            view="outlined-danger"
            disabled={busy}
            aria-label={`Отключить сотрудника: ${row.fullName}`}
            onClick={() => setConfirm(true)}
          >
            Отключить сотрудника
          </Button>
          <AdminConfirm
            open={confirm}
            title="Отключить доступ сотруднику?"
            confirmLabel="Отключить сотрудника"
            busy={busy}
            onClose={() => setConfirm(false)}
            onConfirm={() =>
              submit(async () => {
                if (!row.name) return;
                await api.disable(row.name, { etag: row.etag });
                saved(
                  "Доступ отключён. Следующий запрос сотрудника будет отклонён, авторство сохранится. Включение возможно только через администратора БД.",
                );
              })
            }
          >
            <p>
              Сотрудник {row.fullName} потеряет доступ со следующего запроса — сразу и без
              предупреждения.
            </p>
            <p>
              Авторство и возможность передачи незавершённой работы сохранятся. Включение возможно
              только через администратора БД.
            </p>
            {action.error && <Alert theme="danger" message={action.error} />}
          </AdminConfirm>
        </div>
      )}
    </Editor>
  );
}
