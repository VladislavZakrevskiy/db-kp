import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "@gravity-ui/uikit";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useUnit } from "effector-react";

import { createTransport, type Model } from "../../shared/api";
import { unauthorized } from "./api";
import { FamilyPanel } from "./familyPanel";
import styles from "./family.module.css";

declare module "@tanstack/react-router" {
  interface HistoryState {
    familyScope?: string;
  }
}

type Recipient = {
  base: string;
  book: boolean;
  manage: boolean;
  medical: boolean;
  self: boolean;
  version: string;
  label: string;
  denied: () => void;
};

const personal: Recipient = {
  base: "/v1/me",
  book: true,
  manage: true,
  medical: false,
  self: true,
  version: "self",
  label: "Я",
  denied: () => {},
};
const RecipientContext = createContext(personal);
export function useRecipient() {
  const recipient = useContext(RecipientContext);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useMemo(
    () => ({
      ...recipient,
      denied() {
        if (mounted.current) recipient.denied();
      },
    }),
    [recipient],
  );
}

export type Grant = Model<"FamilyProfile"> & {
  name: string;
  displayName: string;
  etag: string;
  validUntil: string;
  permissions: string[];
};

function activeGrant(item: Model<"FamilyProfile">): item is Grant {
  return (
    !!item.name &&
    /^profiles\/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(item.name) &&
    !!item.displayName &&
    !!item.etag &&
    !!item.validUntil &&
    Date.parse(item.validUntil) > Date.now() &&
    !!item.permissions?.some((permission) => ["BOOK", "MANAGE", "MEDICAL"].includes(permission))
  );
}

type Selection = { grant: Grant; scope: string };
const FamilyContext = createContext<{
  bar: ReactNode;
  open: () => void;
  scope?: string;
} | null>(null);

export function useFamily() {
  const family = useContext(FamilyContext);
  if (!family) throw new Error("Семья доступна только в кабинете пациента");
  return family;
}

export function FamilyProvider({
  token,
  publicEntry,
  linked,
  children,
}: {
  token: string;
  publicEntry: boolean;
  linked: boolean;
  children: ReactNode;
}) {
  const nav = useNavigate();
  const expire = useUnit(unauthorized);
  const historyScope = useLocation({ select: (location) => location.state.familyScope });
  const path = useLocation({ select: (location) => location.pathname });
  const [selected, setSelected] = useState<Selection>();
  const [switching, setSwitching] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Grant[]>();
  const [blocked, setBlocked] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const dirty = useRef(false);
  const grant = selected?.grant;
  const scope = selected?.scope;
  const mismatch = historyScope !== scope;
  const reset = publicEntry && (!!selected || revoked);
  const watch = !!grant || open;

  // Inputs on a previous screen are gone once the route changes.
  useLayoutEffect(() => {
    dirty.current = false;
  }, [path]);

  const denied = useCallback(() => {
    if (!selected) return;
    dirty.current = false;
    setRevoked(true);
    setOpen(false);
    setItems(undefined);
    setSelected(undefined);
  }, [selected]);

  const recipient = useMemo<Recipient>(
    () =>
      grant
        ? {
            base: `/v1/me/${grant.name}`,
            self: false,
            label: grant.displayName,
            version: grant.etag,
            book: grant.permissions.includes("BOOK"),
            manage: grant.permissions.includes("MANAGE"),
            medical: grant.permissions.includes("MEDICAL"),
            denied,
          }
        : { ...personal, medical: linked },
    [grant, denied, linked],
  );

  useEffect(() => {
    if (switching) return;
    if (reset) {
      setSelected(undefined);
      setRevoked(false);
      setOpen(false);
      dirty.current = false;
    } else if (mismatch && !revoked) {
      // History carries only a transient nonce. Never restore a grant from it.
      void nav({ to: "/patient", replace: true, state: { familyScope: scope } });
    }
  }, [mismatch, nav, reset, revoked, scope, switching]);

  useEffect(() => {
    if (!watch || switching) return;
    const request = createTransport({ getToken: () => token, onUnauthorized: () => expire(token) });
    let controller: AbortController | undefined;
    let deadline: number | undefined;
    function hide() {
      controller?.abort();
      setItems(undefined);
      setBlocked(true);
    }
    async function refresh(lock: boolean) {
      if (document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      if (lock) setBlocked(true);
      try {
        const result = await request<Model<"ListMyProfilesResponse">>(
          "me/profiles",
          { method: "GET" },
          signal,
        );
        if (signal.aborted) return;
        const next = (result.items ?? []).filter(activeGrant);
        if (
          grant &&
          !next.some(
            (item) =>
              item.name === grant.name &&
              item.etag === grant.etag &&
              item.validUntil === grant.validUntil &&
              item.displayName === grant.displayName &&
              item.permissions.length === grant.permissions.length &&
              item.permissions.every((p) => grant.permissions.includes(p)),
          )
        ) {
          denied();
          return;
        }
        setItems(next);
        setBlocked(false);
        setFailed(false);
        window.clearTimeout(deadline);
        const end = Math.min(...next.map((item) => Date.parse(item.validUntil)));
        if (end - Date.now() <= 2_147_483_647) {
          deadline = window.setTimeout(
            () => {
              if (grant && Date.parse(grant.validUntil) <= Date.now()) denied();
              else void refresh(true);
            },
            Math.max(0, end - Date.now()),
          );
        }
      } catch {
        if (signal.aborted) return;
        setItems(undefined);
        setFailed(true);
        setBlocked(true);
      }
    }
    const resume = () => (document.hidden ? hide() : void refresh(true));
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) resume();
    };
    resume();
    const timer = window.setInterval(() => void refresh(false), 30_000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    return () => {
      controller?.abort();
      window.clearTimeout(deadline);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  }, [grant, watch, switching, revision, token, expire, denied]);

  async function choose(next?: Grant) {
    if (next && !activeGrant(next)) return;
    if (
      !revoked &&
      !blocked &&
      (dirty.current || path === "/patient/book") &&
      !window.confirm(
        "При смене получателя несохранённые данные и выбор времени будут потеряны. Продолжить?",
      )
    )
      return;
    const selection = next && { grant: next, scope: crypto.randomUUID() };
    setSwitching(true);
    setOpen(false);
    setItems(undefined);
    setFailed(false);
    dirty.current = false;
    try {
      await nav({ to: "/patient", replace: true, state: { familyScope: selection?.scope } });
      setSelected(selection);
      setBlocked(!!selection);
      setRevoked(false);
    } finally {
      setSwitching(false);
    }
  }

  const retry = () => setRevision((value) => value + 1);
  if (switching || reset || (mismatch && !revoked)) return null;
  if (revoked || (grant && blocked))
    return (
      <main className={styles.gate}>
        <p role="status">
          {revoked
            ? "Доступ к профилю прекращён. Записи сохранены. Для проверки полномочий обратитесь в регистратуру."
            : failed
              ? "Не удалось проверить полномочия. Данные скрыты."
              : "Проверяем полномочия…"}
        </p>
        {!revoked && failed && <Button onClick={retry}>Повторить проверку</Button>}
        <Button size="xl" onClick={() => void choose()}>
          Вернуться в свой профиль
        </Button>
      </main>
    );

  const bar = (
    <div className={styles.family}>
      <div className={styles.row}>
        <Button size="xl" aria-expanded={open} onClick={() => setOpen(!open)}>
          Я / близкие
        </Button>
        <span aria-live="polite">
          Получатель:{" "}
          <strong>
            <bdi>{recipient.label}</bdi>
          </strong>
        </span>
      </div>
      {open && (
        <FamilyPanel
          token={token}
          items={blocked ? undefined : items}
          failed={failed}
          selected={grant?.name}
          choose={choose}
          refresh={retry}
          close={() => setOpen(false)}
        />
      )}
    </div>
  );
  return (
    <FamilyContext.Provider value={{ bar, scope, open: () => setOpen(true) }}>
      <RecipientContext.Provider value={recipient} key={scope ?? "self"}>
        <div
          onInputCapture={() => {
            dirty.current = true;
          }}
        >
          {children}
        </div>
      </RecipientContext.Provider>
    </FamilyContext.Provider>
  );
}
