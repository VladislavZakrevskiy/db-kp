import { useState } from "react";
import { Alert, Button, Text } from "@gravity-ui/uikit";
import type { Staff } from "../../../entities/staff";
import { ApiError } from "../../../shared/api";
import { today, useRead } from "../../../shared/lib";
import { Field } from "../../../shared/ui";
import styles from "../admin.module.css";
import {
  denied,
  disable,
  readCatalog,
  readGrants,
  rubles,
  setGrant,
  type Grant,
} from "../model/catalog";
import { AdminConfirm, AdminNotice } from "./admin-kit";
import { GrantForm, ServiceForm, type Save } from "./catalog-forms";
import css from "./catalog.module.css";
import { AdminRows } from "./loading";

type Directory = { staff: Staff[]; directoryLoading: boolean; error?: string };
type Editor = { kind: "service" } | { kind: "grant"; grant?: Grant };

export function Catalog(props: Directory) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <section className={styles.section} aria-label="Каталог услуг">
      <div>
        <Button view="outlined" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
          {open ? "Свернуть каталог услуг" : "Каталог услуг и допуски врачей"}
        </Button>
      </div>
      {open && <CatalogContent {...props} busy={busy} setBusy={setBusy} />}
    </section>
  );
}

function CatalogContent({
  staff,
  directoryLoading,
  error,
  busy,
  setBusy,
}: Directory & { busy: boolean; setBusy: (value: boolean) => void }) {
  const [date, setDate] = useState(today);
  const [code, setCode] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [confirm, setConfirm] = useState<"disable" | Grant>();
  const [failure, setFailure] = useState("");
  const [stale, setStale] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [note, setNote] = useState("");
  const [affected, setAffected] = useState(0);
  const list = useRead(date || null, (signal) => readCatalog(date, signal));
  const terms = list.data?.find((item) => item.service?.code === code);
  const service = terms?.service;
  const grants = useRead(service && !blocked ? code : null, (signal) => readGrants(code, signal));
  const name = (grant: Grant) =>
    staff.find((s) => s.name === grant.doctor)?.fullName ?? grant.doctor;

  function reset() {
    setEditor(undefined);
    setFailure("");
    setStale(false);
    setNote("");
    setAffected(0);
  }
  function refresh() {
    reset();
    setBlocked(false);
    list.refresh();
    grants.refresh();
  }
  const save: Save = async (action) => {
    if (busy || stale) return;
    setBusy(true);
    setFailure("");
    setConfirm(undefined);
    try {
      const result = await action();
      refresh();
      if (result.date) setDate(result.date);
      setNote(result.note);
      setAffected(result.affected ?? 0);
    } catch (e) {
      if (denied(e)) setBlocked(true);
      else {
        setStale(e instanceof ApiError && e.code === 10);
        setFailure(e instanceof Error ? e.message : "Не удалось сохранить изменения.");
      }
    } finally {
      setBusy(false);
    }
  };

  if (blocked || list.data === null || grants.data === null)
    return (
      <div className={styles.toolbar}>
        <Text>Нет разрешения на управление каталогом услуг.</Text>
        <Button onClick={refresh}>Проверить доступ</Button>
      </div>
    );
  const locked = busy || !!editor || stale;
  return (
    <div className={css.content}>
      <div className={styles.filters}>
        <Field
          label="Условия на дату (МСК)"
          type="date"
          value={date}
          disabled={locked}
          onChange={(value) => {
            reset();
            setDate(value);
            setCode("");
          }}
        />
        <Button disabled={busy || (!!editor && !stale) || !date} onClick={refresh}>
          Обновить
        </Button>
        {list.data && (
          <Button
            disabled={locked}
            onClick={() => {
              reset();
              setCode("");
              setEditor({ kind: "service" });
            }}
          >
            Новая услуга
          </Button>
        )}
      </div>
      <AdminNotice note={note} error={list.error} />
      {affected > 0 && (
        <Alert
          theme="warning"
          message={`Требуют внимания: ${affected}. Передайте записи в регистратуру. Они не отменены.`}
        />
      )}
      {list.loading && <AdminRows rows={3} cols={2} compact />}
      {list.data?.length === 0 && <Text>Услуг пока нет.</Text>}
      {list.data && !editor && (
        <ul className={styles.list}>
          {list.data.map((item) => {
            const s = item.service;
            const price = item.price;
            if (!s?.code) return null;
            return (
              <li key={s.code}>
                <button
                  type="button"
                  className={styles.entry}
                  disabled={locked}
                  aria-expanded={code === s.code}
                  onClick={() => {
                    reset();
                    grants.refresh();
                    setCode(code === s.code ? "" : s.code!);
                  }}
                >
                  <span>
                    <b>
                      {s.displayName} · {s.code}
                    </b>
                    {!s.active && " · Отключена"}
                    <small>
                      {price?.priceKopecks
                        ? `${rubles(price.priceKopecks)} ₽ · ${price.durationMinutes} мин · версия ${item.version}`
                        : "Нет цены на эту дату"}
                    </small>
                  </span>
                  <span>{code === s.code ? "Скрыть" : "Открыть"}</span>
                </button>
                {code === s.code && (
                  <div className={css.details}>
                    <Text>
                      {s.kind} · от {s.minAge ?? 0} лет
                      {s.maxAge ? ` до ${s.maxAge} включительно` : ""} ·{" "}
                      {s.requiresReferral ? "нужно назначение" : "без назначения"}
                    </Text>
                    {s.description && <Text>{s.description}</Text>}
                    <Text>Подготовка: {s.preparation || "не указана"}</Text>
                    {price && (
                      <Text>
                        Цена с {price.validFrom} до {price.validTo || "∞"} (не включая, МСК)
                      </Text>
                    )}
                    <div className={styles.toolbar}>
                      <Button
                        disabled={locked || !s.etag}
                        onClick={() => setEditor({ kind: "service" })}
                      >
                        Новая версия
                      </Button>
                      {s.active && (
                        <Button
                          view="outlined-danger"
                          disabled={locked || !s.etag}
                          onClick={() => setConfirm("disable")}
                        >
                          Отключить услугу
                        </Button>
                      )}
                    </div>
                    <b>Допуски врачей · МСК, дата окончания не включается</b>
                    <AdminNotice error={grants.error || error} />
                    {grants.loading || directoryLoading ? (
                      <AdminRows rows={2} cols={2} compact />
                    ) : (
                      <>
                        {grants.data?.map((grant) => (
                          <div className={styles.toolbar} key={grant.name}>
                            <span>
                              {name(grant)} · {grant.validFrom} — {grant.validTo || "∞"}
                              {grant.revoked && " · Отозван"}
                            </span>
                            {!grant.revoked && (
                              <>
                                {s.active && (
                                  <Button
                                    disabled={locked || !grant.etag}
                                    onClick={() => setEditor({ kind: "grant", grant })}
                                  >
                                    Изменить срок
                                  </Button>
                                )}
                                <Button
                                  disabled={locked || !grant.etag}
                                  onClick={() => setConfirm(grant)}
                                >
                                  Отозвать
                                </Button>
                              </>
                            )}
                            {!!grant.affectedBookings && (
                              <Text color="warning-heavy">
                                Требуют внимания: {grant.affectedBookings}
                              </Text>
                            )}
                          </div>
                        ))}
                        {grants.data?.length === 0 && <Text>Допусков нет.</Text>}
                        {grants.data && s.active && !error && (
                          <div>
                            <Button disabled={locked} onClick={() => setEditor({ kind: "grant" })}>
                              Добавить допуск
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editor?.kind === "service" && (
        <ServiceForm terms={terms} date={date} busy={busy || stale} save={save} />
      )}
      {editor?.kind === "grant" && (
        <GrantForm
          code={code}
          staff={staff}
          grant={editor.grant}
          date={date}
          busy={busy || stale}
          save={save}
        />
      )}
      <div role="alert">
        <AdminNotice error={failure} />
      </div>
      {stale ? (
        <div>
          <Button onClick={refresh}>Загрузить актуальные данные и сбросить правки</Button>
        </div>
      ) : (
        editor && (
          <div>
            <Button disabled={busy} onClick={reset}>
              Отмена
            </Button>
          </div>
        )
      )}
      {confirm && (
        <AdminConfirm
          open
          title={confirm === "disable" ? "Отключить услугу?" : "Отозвать допуск?"}
          confirmLabel={confirm === "disable" ? "Отключить" : "Отозвать"}
          onClose={() => setConfirm(undefined)}
          onConfirm={() =>
            save(async () => {
              if (confirm === "disable") {
                await disable({ code, etag: service?.etag });
                return { note: "Услуга отключена. Проверьте будущие записи в регистратуре." };
              }
              const { name, doctor, validFrom, validTo, etag } = confirm;
              const result = await setGrant({
                resource: { name, doctor, code, validFrom, validTo, etag, revoked: true },
              });
              return { note: "Допуск отозван.", affected: result.affectedBookings };
            })
          }
        >
          {service?.displayName}
          {confirm !== "disable" && ` · ${name(confirm)}`}. Новые записи будут недоступны. Прежние
          сохранятся и могут потребовать внимания.
        </AdminConfirm>
      )}
    </div>
  );
}
