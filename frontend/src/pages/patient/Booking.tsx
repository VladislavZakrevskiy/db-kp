import { Alert, Button } from "@gravity-ui/uikit";
import { useEffect, useMemo, useRef, useState } from "react";

import { createTransport, type Model } from "../../shared/api";
import { local, statusLabel, useRead } from "../../shared/lib";
import { type MyAppointment, portal, type PortalProfile, unauthorized } from "./api";
import { BookService, ServiceInfo, termsIssue } from "./BookService";
import { useRecipient } from "./family";
import { BookCatalog, BookSkeleton, type Choice, useSchedule, when } from "./BookCatalog";
import styles from "./Booking.module.css";

type BookingProps = {
  token: string;
  profile?: PortalProfile;
  step?: Model<"BookingOption">;
  initialDoctor?: string;
  initialChoice?: Choice;
  appointment?: MyAppointment;
  onDone: (name: string) => void;
  onCourses: () => void;
  onProfile: (choice: Choice) => void;
};

type Command = Choice & { requestId: string; name?: string; etag?: string; option?: Model<"BookingOption"> };
type Saved = { key: string; choice?: Choice; pending?: Command; step?: Model<"BookingOption"> };

// Only the public selection and replay fields survive a reload in this tab.
// A reload of /patient/book loses the parent’s in-memory reschedule target.
async function restore(scope: string): Promise<Saved> {
  const bytes = new TextEncoder().encode(scope);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const key = `mis.patient.book.${btoa(String.fromCharCode(...new Uint8Array(hash)))}`;
  const raw = sessionStorage.getItem(key);
  if (!raw) return { key };
  const value = JSON.parse(raw);
  if (!value.publicKey || !Number.isFinite(Date.parse(value.startsAt)) ||
      (value.name && (!/^appointments\/[\w-]+$/.test(value.name) || !value.etag))) {
    throw new Error("Не удалось прочитать данные записи. Проверьте раздел «Мои записи».");
  }
  return value.requestId ? { key, pending: value } : { key, choice: value, step: value.step };
}

export function Booking(props: BookingProps) {
  const { token, appointment, initialDoctor, initialChoice, step } = props;
  const { base, version, self, book, manage, medical } = useRecipient();
  const identity = JSON.stringify([token, base, version, book, manage, medical]);
  const scope = JSON.stringify([identity, appointment?.name, appointment?.etag, initialDoctor, initialChoice?.publicKey,
    initialChoice?.startsAt, step?.code, step?.step, step?.stepEtag]);
  const allowed = appointment ? manage : book && (!step || !!(medical && step.code && step.step && step.stepEtag));
  const draft = useRead(allowed ? scope : null, () => restore(identity));
  const storage = useRef<string>();
  useEffect(() => {
    if (draft.data) storage.current = draft.data.key;
  }, [draft.data]);
  useEffect(() => () => {
    if (storage.current) sessionStorage.removeItem(storage.current);
    storage.current = undefined;
  }, [identity, allowed]);
  if (!allowed) return <p role="alert">Запись недоступна. Проверьте полномочия и актуальность назначения.</p>;
  if (draft.error) return <div role="alert" className={styles.stack}>
    <p>Не удалось проверить предыдущую операцию. Проверьте «Мои записи» и доступ к хранилищу браузера.</p>
    <Button size="xl" onClick={draft.refresh}>Повторить проверку</Button>
  </div>;
  if (!draft.data) return <BookSkeleton />;
  const saved = draft.data;
  const resume = self && !appointment && saved.choice && initialChoice?.publicKey === saved.choice.publicKey &&
    initialChoice?.startsAt === saved.choice.startsAt;
  return <BookingForm key={scope} {...props} initialChoice={self ? initialChoice : undefined}
    step={step ?? (resume && medical ? saved.step : undefined)} saved={saved} />;
}

function BookingForm({ token, profile, appointment, initialDoctor, initialChoice, onDone, onCourses, onProfile, saved, step }:
  BookingProps & { saved: Saved }) {
  const { base, label, self, book, manage, medical, denied } = useRecipient();
  const [pending, setPending] = useState(saved.pending);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [recheck, setRecheck] = useState<string>();
  const [stepConflict, setStepConflict] = useState<string>();
  const restored = saved.choice;
  const selection = saved.pending || (step && step.step !== saved.step?.step) || appointment || !self ? undefined :
    initialChoice && (restored?.publicKey !== initialChoice.publicKey || restored.startsAt !== initialChoice.startsAt)
      ? initialChoice : restored ?? initialChoice;
  const [service, setService] = useState(selection?.offer?.code ?? "");
  const [catalog, setCatalog] = useState(!initialChoice || !!selection?.offer);
  const [doctor, setDoctor] = useState(appointment?.publicKey ?? initialDoctor ?? selection?.publicKey ?? "");
  const [choice, setChoice] = useState<Choice | undefined>(
    !appointment && selection?.publicKey === doctor ? selection : undefined,
  );
  const [day, setDay] = useState(local(choice?.startsAt).slice(0, 10));
  const origin = useRef<HTMLElement>();
  const check = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  const notice = useRef<HTMLDivElement>(null);
  const read = useMemo(() => {
    const request = createTransport({ getToken: () => token, onUnauthorized: () => unauthorized(token) });
    let revoked = false;
    return async <T,>(path: string, signal: AbortSignal) => {
      try {
        return await request<T>(`${base.slice(4)}/${path}`, { method: "GET" }, signal);
      } catch (reason) {
        if (!signal.aborted && !revoked && reason instanceof Error && "code" in reason && reason.code === 7) {
          revoked = true;
          setBlocked(true);
          denied();
        }
        throw reason;
      }
    };
  }, [base, token, denied]);
  const latest = useRead(recheck ? `${base}/${recheck}` : null, (signal) => read<MyAppointment>(`${recheck}`, signal));
  // An aborted confirmation may be a tariff change or another booking of this step.
  const courses = useRead(stepConflict ?? null, (signal) => read<Model<"ListCoursesResponse">>("courses", signal));
  const checkStep = stepConflict && !courses.data?.items?.some((course) =>
    course.status === "ACTIVE" && course.steps?.some((item) =>
      item.name === step?.step && item.etag === step?.stepEtag && item.status === "AVAILABLE" && !item.appointment));
  const visit = recheck ? latest.data : appointment;
  const moving = Boolean(recheck || appointment);
  const code = moving ? visit?.service?.code ?? "" : step?.code ?? service;
  const canMove = !moving || !!(manage && visit?.status === "BOOKED" && !visit.performedAt && !visit.service?.needsAttention &&
    (!visit.service || visit.service.code) && visit.name && visit.etag && visit.publicKey &&
    visit.startsAt && Date.parse(visit.startsAt) > Date.now());
  const move = useMemo(() => {
    if (!visit?.service || !visit.name) return;
    const path = `${visit.name}/availability`;
    return (date: string, signal: AbortSignal) =>
      read<Model<"ServiceAvailability">>(`${path}?date=${date}`, signal);
  }, [read, visit?.name, visit?.service]);
  const { schedule, reload, loading } = useSchedule(!pending && !blocked && !checkStep && canMove, code,
    self ? profile?.etag : undefined, move, visit);
  const current = schedule?.doctors.get(visit?.publicKey ?? doctor);
  const available = choice && current?.key === choice.publicKey && current.slots.includes(choice.startsAt);
  const offer = visit?.service ?? schedule?.terms.get(local(choice?.startsAt).slice(0, 10));
  const priceIssue = code ? termsIssue(offer, !!step || moving, moving) : undefined;
  const changed = !moving && choice?.offer && offer && choice.offer.version !== offer.version;
  const issue = !moving && self && (!profile?.fullName?.trim() || !profile.phone?.trim() || !profile.birthDate)
    ? "Для записи укажите имя, телефон и дату рождения в профиле. Затем вернитесь к выбору времени." : "";

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (error || pending) notice.current?.focus();
  }, [error, pending]);

  useEffect(() => {
    if (!schedule || loading || busy || !choice || available) return;
    if (schedule.failed.has(local(choice.startsAt).slice(0, 10))) return;
    sessionStorage.removeItem(saved.key);
    setChoice(undefined);
    setDay("");
    setError("Выбранное время больше недоступно. Проверьте другие дни и свободное время у этого врача." +
      (moving ? " Если подходящего времени нет, обратитесь в регистратуру." : ""));
  }, [schedule, loading, busy, choice, available, saved.key, moving]);

  const confirming = Boolean(choice && schedule && !checkStep);
  useEffect(() => {
    if (confirming) check.current?.focus();
    else if (!error && origin.current) {
      if (origin.current.isConnected) origin.current.focus();
      else notice.current?.focus();
      origin.current = undefined;
    }
  }, [confirming, error, profile?.etag]);

  function remember(value: Choice | Command) {
    try {
      const { offer: terms, ...fields } = value;
      sessionStorage.setItem(saved.key, JSON.stringify("requestId" in fields || !terms ? fields :
        { ...fields, step, offer: { code: terms.code, version: terms.version, priceKopecks: terms.priceKopecks,
          currency: terms.currency, durationMinutes: terms.durationMinutes } }));
      return true;
    } catch {
      setError("Не удалось сохранить выбор в браузере. Команда не отправлена.");
      setChoice(undefined);
      return false;
    }
  }

  async function send(command: Command) {
    if (busy || !remember(command)) return;
    setBusy(true);
    setError("");
    const { startsAt, publicKey, requestId, etag, name, option } = command;
    let result: MyAppointment;
    try {
      result = name
        ? await portal<MyAppointment>(token, `${base}/${name}:reschedule`, { startsAt, requestId, etag })
        : await portal<MyAppointment>(token, `${base}/appointments`, { publicKey, startsAt, requestId, option });
      if (!result?.name) throw new Error("Нет подтверждения записи");
    } catch (reason) {
      if (!mounted.current) return;
      setBusy(false);
      setChoice(undefined);
      const code = reason instanceof Error && "code" in reason ? Number(reason.code) : 0;
      if (![3, 5, 6, 7, 8, 9, 10, 11, 16].includes(code)) {
        setPending(command);
        setError("Ответ не получен. Запись могла сохраниться. Повторите исходную операцию — второй записи не будет.");
        return;
      }
      sessionStorage.removeItem(saved.key);
      setPending(undefined);
      if (code === 7 || code === 16 || (name && code === 5)) {
        setBlocked(true);
        if (code === 7) denied();
        return;
      }
      const detail = reason instanceof Error ? reason.message : "";
      setDoctor(publicKey);
      if (code === 10 && option?.step) setStepConflict(requestId);
      if (code === 10 && option && !name && (!option.step || step?.step === option.step)) {
        setService(option.code ?? "");
        setDay(local(startsAt).slice(0, 10));
        setChoice(command);
        setError("Цена или условия изменились. Проверьте стоимость и подтвердите заново.");
      } else {
        setError(code === 10 ? "Данные изменились. Проверьте актуальное время и выберите новое." :
          `${name ? "Перенести запись" : "Записаться"} не удалось. ${detail}` +
          (name ? " Исходная запись не изменена. Если условия недоступны, обратитесь в регистратуру." : ""));
      }
      if (name) {
        setRecheck(name);
        latest.refresh();
      }
      reload();
      return;
    }
    if (!mounted.current) return;
    sessionStorage.removeItem(saved.key);
    onDone(result.name);
  }

  function closeChoice() {
    sessionStorage.removeItem(saved.key);
    setError("");
    setChoice(undefined);
  }

  function confirm() {
    if (!choice || !available || loading || priceIssue || !canMove || (!self && !moving && !code)) return;
    if (issue) {
      if (remember(choice)) onProfile(choice);
      return;
    }
    if (Date.parse(choice.startsAt) <= Date.now()) {
      closeChoice();
      setError("Время уже прошло. Выберите другой интервал.");
      reload();
      return;
    }
    const option = !moving && code ? { code, version: offer?.version, step: step?.step, stepEtag: step?.stepEtag } : undefined;
    void send({ ...choice, offer, option, requestId: crypto.randomUUID(), name: visit?.name, etag: visit?.etag });
  }

  if (blocked || (pending && (pending.name ? !manage : !book || (!self && !pending.option?.code) ||
    (pending.option?.step && !medical)))) return <p role="alert">Доступ к записи закрыт. Обратитесь в регистратуру.</p>;
  if (checkStep) {
    if (!courses.data && !courses.error) return <p role="status">Проверяем назначение…</p>;
    return <div ref={notice} tabIndex={-1} className={styles.panel}>
      <p role="alert">{courses.error ? "Не удалось проверить назначение." : "Шаг курса изменился."} Новая запись не создана.</p>
      <Button size="xl" view="action" onClick={onCourses}>Проверить курс</Button>
    </div>;
  }
  if (pending) return <div ref={notice} tabIndex={-1} className={styles.panel}>
    <h1>{pending.name ? "Проверка переноса" : "Проверка записи"}</h1>
    <p>Получатель: {label} · {when(pending.startsAt)} МСК</p>
    <p role="status">{busy ? "Проверяем, прошла ли запись…" : error ||
      "Предыдущая операция не подтверждена. Повтор отправит те же данные и не создаст дубль."}</p>
    <div><Button size="xl" view="action" loading={busy} onClick={() => void send(pending)}>
      Повторить исходную команду
    </Button></div>
  </div>;

  return <div className={styles.stack}>
    <h1>{moving ? "Перенести запись" : "Записаться к врачу"}</h1>
    {step && <p>Шаг курса по назначению врача</p>}
    <div ref={notice} tabIndex={-1}>
      {error && <div role="alert"><Alert theme="danger" message={error} /></div>}
    </div>
    {!confirming && visit && <div className={styles.panel}>
      <h2>Текущая запись</h2>
      <p>{visit.doctorFullName} · {visit.specialty}</p>
      <p>{visit.startsAt && when(visit.startsAt)} МСК · {statusLabel(visit.status)}</p>
      {visit.service && <ServiceInfo offer={visit.service} />}
      {!canMove && <p>Самостоятельный перенос недоступен. Обратитесь в регистратуру.</p>}
      <div><Button size="l" disabled={busy} onClick={() => visit.name && onDone(visit.name)}>К записи</Button></div>
    </div>}
    {latest.error && <div role="alert">Не удалось проверить текущую запись. <Button onClick={latest.refresh}>Повторить</Button></div>}
    {!moving && !step && !confirming && !catalog &&
      <div><Button size="l" onClick={() => setCatalog(true)}>Выбрать услугу</Button></div>}
    {!moving && !step && !confirming && catalog && <BookService doctor={doctor}
      date={day || local(current?.slots[0]).slice(0, 10)} code={code} self={self}
      onSelect={(value) => { setService(value); setError(""); closeChoice(); }} />}
    {((!schedule && canMove) || latest.loading) && <BookSkeleton />}
    <div hidden={confirming}>
      {schedule && canMove && <BookCatalog schedule={schedule} loading={loading} reload={reload}
        fixed={moving} selected={visit?.publicKey ?? doctor} day={day} onDay={setDay}
        snapshot={visit?.service} prescribed={!!step} requireService={!self && !moving}
        onDoctor={(key) => { setDoctor(key); setDay(""); setError(""); }}
        onSlot={(slot, button) => {
          origin.current = button;
          // FamilyProvider tracks unsaved input, including a keyboard-picked slot.
          button.dispatchEvent(new Event("input", { bubbles: true }));
          setDoctor(slot.publicKey);
          setChoice(slot);
          setError("");
        }} />}
    </div>
    {choice && schedule && <section className={styles.panel} aria-labelledby="book-check"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) closeChoice();
      }}>
      <h2 id="book-check" ref={check} tabIndex={-1}>{moving ? "Проверьте перенос" : "Проверьте запись"}</h2>
      {current && <strong>{current.name} · {current.specialty}</strong>}
      {visit?.startsAt && <p>Было: {when(visit.startsAt)} МСК</p>}
      <p>Получатель: {label}</p>
      <p>{moving && "Станет: "}{when(choice.startsAt)} МСК{!code && " · 30 минут"}</p>
      {changed && choice.offer && <div role="alert">Цена или условия изменились. Было:
        <ServiceInfo offer={choice.offer} />Новые условия:</div>}
      {moving && offer && <p>Стоимость и длительность исходной записи сохраняются.</p>}
      {offer && <ServiceInfo offer={offer} />}
      {priceIssue && <p role="alert">{priceIssue} <Button onClick={reload}>Обновить расписание</Button></p>}
      <p>ул. Примерная, 1</p>
      {busy ? <p role="status">Ждём подтверждения…</p> :
        !available ? <div role="alert">
          {loading ? "Проверяем свободное время…" : <>
            Не удалось проверить время. {moving && "Для переноса обратитесь в регистратуру. "}
            <Button onClick={reload}>Обновить расписание</Button>
          </>}
        </div> :
        <><p>Время ещё не забронировано.</p>
          {issue && <p>{issue}</p>}
          {self && !profile?.linked && !moving && <p>До подключения карты доступна одна предстоящая запись. Перед приёмом подойдите в регистратуру с документом.</p>}
        </>}
      <div className={styles.row}>
        <Button size="xl" disabled={busy} onClick={closeChoice}>Изменить выбор</Button>
        <Button size="xl" view="action" loading={busy} disabled={!available || !canMove || loading || !!priceIssue} onClick={confirm}>
          {issue ? "Перейти в профиль" : moving ? "Подтвердить перенос" : changed ? "Подтвердить новые условия" : "Подтвердить запись"}
        </Button>
      </div>
    </section>}
  </div>;
}
