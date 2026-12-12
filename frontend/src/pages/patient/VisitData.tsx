import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { Model } from "../../shared/api";
import { collect } from "../../shared/lib";
import { type MyAppointment, portal } from "./api";
import { useRecipient } from "./family";

const Denial = createContext<(() => void) | null>(null);

export function RecipientScope({ token, children }: { token: string; children: ReactNode }) {
  const { base, version, book, manage, medical, self, denied } = useRecipient();
  if (!base || (!self && base === "/v1/me") || !(book || manage || medical)) {
    return <p role="alert">Профиль недоступен. Проверьте права в разделе «Семья».</p>;
  }
  return (
    <Access
      key={JSON.stringify([token, base, version, book, manage, medical, self])}
      denied={denied}
    >
      {children}
    </Access>
  );
}

function Access({ children, denied }: { children: ReactNode; denied: () => void }) {
  const [blocked, setBlocked] = useState(false);
  const notify = useRef(denied);
  useLayoutEffect(() => {
    notify.current = denied;
  }, [denied]);
  const close = useCallback(() => {
    setBlocked(true);
    notify.current();
  }, []);
  return blocked ? (
    <p role="alert">Доступ закрыт. Проверьте выбранный профиль и полномочия.</p>
  ) : (
    <Denial.Provider value={close}>{children}</Denial.Provider>
  );
}

export function useAccessDenied() {
  const close = useContext(Denial);
  if (!close) throw new Error("Не выбран получатель");
  return close;
}

export function errorCode(error: unknown) {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

export function visitPath(base: string, name: string) {
  const id = name.replace(/^appointments\//, "");
  if (!/^[\w~-][\w.~-]*$/.test(id)) throw new Error("Некорректная запись");
  return `${base}/appointments/${id}`;
}

function materialsOnly({
  name,
  doctorFullName,
  specialty,
  startsAt,
  status,
  summary,
}: MyAppointment): MyAppointment {
  return { name, doctorFullName, specialty, startsAt, status, summary };
}

function organizational(visit: MyAppointment): MyAppointment {
  const record = { ...visit };
  delete record.summary;
  delete record.performedAt;
  delete record.updatedAt;
  if (visit.service) {
    record.service = { ...visit.service };
    if (visit.service.course || visit.service.step || visit.service.ordinal) {
      delete record.service.displayName;
      delete record.service.code;
      delete record.service.version;
    }
    delete record.service.course;
    delete record.service.step;
    delete record.service.ordinal;
  }
  return record;
}

function useProjection() {
  const { medical, book, manage } = useRecipient();
  if (!medical) return organizational;
  return book || manage ? undefined : materialsOnly;
}

async function list(token: string, base: string, signal: AbortSignal) {
  return collect((pageToken) => {
    signal.throwIfAborted();
    const query = new URLSearchParams({ pageSize: "100" });
    if (pageToken) query.set("pageToken", pageToken);
    return portal<Model<"ListMyAppointmentsResponse">>(token, `${base}/appointments?${query}`);
  }, signal);
}

type Snapshot<T> = {
  data?: T;
  checked?: number;
  error?: string;
};

export function useVisits(token: string, revision: number) {
  const { base } = useRecipient();
  const project = useProjection();
  const load = useCallback(
    async (signal: AbortSignal) => {
      const items = await list(token, base, signal);
      return project ? items.map(project) : items;
    },
    [token, base, project],
  );
  return useSnapshot(load, revision);
}

export function useVisit(token: string, name: string, revision: number) {
  const { base } = useRecipient();
  const project = useProjection();
  const load = useCallback(async () => {
    const item = await portal<MyAppointment>(token, visitPath(base, name));
    return project ? project(item) : item;
  }, [token, base, project, name]);
  return useSnapshot(load, revision);
}

export function useCourses(token: string) {
  const { base } = useRecipient();
  const load = useCallback(async () => {
    const response = await portal<Model<"ListCoursesResponse">>(token, `${base}/courses`);
    return (response.items ?? []).filter(
      (course) => course.status === "ACTIVE" || course.status === "STOPPED",
    );
  }, [base, token]);
  return useSnapshot(load, 0);
}

function useSnapshot<T>(load: (signal: AbortSignal) => Promise<T>, revision: number) {
  const { self } = useRecipient();
  const denied = useAccessDenied();
  const [snapshot, setSnapshot] = useState<Snapshot<T>>({});
  const [retry, setRetry] = useState(0);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    async function read() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const data = await load(signal);
        if (!signal.aborted) setSnapshot({ data, checked: Date.now() });
      } catch (error) {
        if (signal.aborted) return;
        const code = errorCode(error);
        if ((code === 7 && !self) || code === 16) {
          denied();
        } else if (code === 5 || code === 7) {
          setSnapshot({ error: "Запись недоступна." });
        } else {
          setSnapshot((previous) => ({ ...previous, error: "Не удалось обновить данные." }));
        }
      } finally {
        pending = false;
      }
    }
    void read();
    const timer = window.setInterval(read, 55_000);
    document.addEventListener("visibilitychange", read);
    window.addEventListener("focus", read);
    window.addEventListener("online", read);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", read);
      window.removeEventListener("focus", read);
      window.removeEventListener("online", read);
    };
  }, [revision, load, retry, denied, self]);
  return { ...snapshot, reload: () => setRetry((value) => value + 1) };
}
