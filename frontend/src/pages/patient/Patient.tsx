import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, Button, Skeleton } from "@gravity-ui/uikit";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";
import { useUnit } from "effector-react";

import type { Model } from "../../shared/api";
import { Account, type AccessMode, message, RecoveryCode } from "./Account";
import { type MyAppointment, portal, type PortalProfile } from "./api";
import { Booking } from "./Booking";
import type { Choice } from "./BookCatalog";
import { FamilyProvider, useFamily, useRecipient } from "./family";
import { Health, NextStep } from "./Health";
import { PatientShell, type PatientSection } from "./PatientShell";
import { Profile } from "./Profile";
import { $session, $token, profileUpdated, type Session, sessionClosed } from "./session";
import { Visits } from "./Visits";
import styles from "./Account.module.css";

const paths = {
  home: "/patient",
  book: "/patient/book",
  visits: "/patient/appointments",
  health: "/patient/health",
  profile: "/patient/profile",
} as const;

function accessMode(path: string): AccessMode | undefined {
  if (path === "/patient/login") return "login";
  if (path === "/patient/register") return "register";
  if (path === "/patient/recover") return "recover";
  return undefined;
}

type PublicSlot = { doctor: string; start: string };

function publicSlot(search: string): PublicSlot | undefined {
  const params = new URLSearchParams(search);
  const doctor = params.get("doctor");
  const start = params.get("start");
  if (
    params.getAll("doctor").length !== 1 ||
    params.getAll("start").length !== 1 ||
    !doctor ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(doctor) ||
    !start ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(start) ||
    !Number.isFinite(Date.parse(start)) ||
    new Date(start).toISOString().slice(0, 19) !== start.slice(0, 19)
  )
    return undefined;
  return { doctor, start };
}

export function Patient() {
  const path = useLocation({ select: (location) => location.pathname.replace(/\/$/, "") });
  const auth = accessMode(path);
  const search = useLocation({ select: (location) => location.searchStr });
  const pendingSlot = useRef<PublicSlot>();
  const represented = useLocation({ select: (location) => !!location.state.familyScope });
  const nav = useNavigate();
  const [token, session, close] = useUnit([$token, $session, sessionClosed]);
  const [notice, setNotice] = useState("");
  const previous = useRef(token);
  const destination = useRef<string>();

  useEffect(() => {
    const slot = publicSlot(search);
    if (!token && previous.current) {
      destination.current = undefined;
      pendingSlot.current = undefined;
      setNotice("Сеанс завершён. Войдите заново.");
      void nav({ to: "/patient/login", replace: true });
    } else if (!token && !auth) {
      destination.current = represented ? paths.home : path;
      pendingSlot.current = path === paths.book ? slot : undefined;
      void nav({ to: "/patient/login", search: pendingSlot.current, replace: true });
    } else if (auth) {
      if (slot) pendingSlot.current = slot;
      if (session && !session.recoveryCode) {
        const selected = pendingSlot.current;
        void nav({
          to: selected ? paths.book : (destination.current ?? paths.home),
          search: selected,
          replace: true,
        });
        pendingSlot.current = undefined;
        destination.current = undefined;
        setNotice("");
      } else if (!slot && pendingSlot.current) {
        // Account links switch between login, registration and recovery without search.
        void nav({ to: path, search: pendingSlot.current, replace: true });
      }
    }
    previous.current = token;
  }, [auth, nav, path, represented, search, session, token]);

  async function logout(allSessions: boolean) {
    close(token);
    try {
      await portal(token, "/v1/me:logout", { allSessions });
    } catch {
      setNotice(
        "В этом окне выполнен выход. Не удалось подтвердить завершение сеансов на сервере. Войдите снова и повторите выход на всех устройствах.",
      );
    }
  }

  if (!token) return <Account key={auth} mode={auth ?? "login"} notice={notice} />;
  return <Verified key={token} token={token} session={session} logout={logout} path={path} />;
}

function Verified({
  token,
  session,
  logout,
  path,
}: {
  token: string;
  session: Session | null;
  logout: (all: boolean) => void;
  path: string;
}) {
  const update = useUnit(profileUpdated);
  const search = useLocation({ select: (location) => location.searchStr });
  const publicEntry = (path === paths.book || path === paths.profile) && !!publicSlot(search);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let generation = 0;
    async function refresh(block: boolean) {
      if (document.hidden) return;
      const id = ++generation;
      if (block) setChecking(true);
      try {
        const profile = await portal<PortalProfile>(token, "/v1/me");
        if (generation === id) {
          update({ token, profile });
          setError("");
        }
      } catch (reason) {
        if (generation === id) setError(message(reason));
      } finally {
        if (generation === id) setChecking(false);
      }
    }
    const hide = () => {
      generation++;
      setChecking(true);
    };
    const resume = () => (document.hidden ? hide() : void refresh(true));
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) resume();
    };
    resume();
    const timer = window.setInterval(() => void refresh(false), 55_000);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      generation++;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [retry, token, update]);

  return (
    <>
      {checking ? (
        <main className={styles.access} aria-label="Проверяем сеанс" aria-busy="true">
          <Skeleton className={styles.pending} />
        </main>
      ) : (
        error && (
          <main className={styles.access}>
            <div className={styles.stack}>
              <Alert theme="danger" message={error} />
              <Button onClick={() => setRetry(retry + 1)}>Повторить проверку</Button>
              <Button onClick={() => logout(false)}>Выйти</Button>
            </div>
          </main>
        )
      )}
      <div hidden={checking || !!error}>
        {session &&
          (session.recoveryCode ? (
            <RecoveryCode code={session.recoveryCode} />
          ) : (
            !accessMode(path) && (
              <FamilyProvider
                token={token}
                publicEntry={publicEntry}
                linked={!!session.profile.linked}
              >
                <Cabinet session={session} path={path} logout={logout} />
              </FamilyProvider>
            )
          ))}
      </div>
    </>
  );
}

function Cabinet({
  session,
  path,
  logout,
}: {
  session: Session;
  path: string;
  logout: (all: boolean) => void;
}) {
  const { token, profile } = session;
  const nav = useNavigate();
  const { id } = useParams({ strict: false });
  const recipient = useRecipient();
  const { scope } = useFamily();
  const state = { familyScope: scope };
  const [booking, setBooking] = useState<{
    doctor?: string;
    appointment?: MyAppointment;
    step?: Model<"BookingOption">;
  }>({});
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const search = useLocation({ select: (location) => location.searchStr });
  const slot = path === paths.book || path === paths.profile ? publicSlot(search) : undefined;
  const initialChoice: Choice | undefined = slot && {
    publicKey: slot.doctor,
    startsAt: slot.start,
  };
  const active =
    path === paths.book
      ? "book"
      : path === paths.health
        ? "health"
        : path === paths.profile
          ? "profile"
          : path === paths.visits || id
            ? "visits"
            : "home";
  function go(target: PatientSection) {
    setBooking({});
    void nav({ to: paths[target], state });
  }
  function onStep(step: Model<"BookingOption">) {
    if (!mounted.current || !recipient.book || !recipient.medical) return;
    setBooking({ step });
    void nav({ to: paths.book, state });
  }
  function visit(name: string) {
    if (!mounted.current) return;
    void nav({
      to: "/patient/appointments/$id",
      state,
      params: { id: name.replace(/^appointments\//, "") },
    });
  }
  const returnToBooking = !!slot && active === "profile";
  return (
    <PatientShell
      displayName={profile.fullName || profile.login || "Пациент"}
      active={active}
      onNavigate={go}
      onLogout={() => logout(false)}
    >
      {active === "profile" && (
        <Profile
          session={session}
          onLogout={logout}
          onSaved={
            returnToBooking
              ? () => {
                  if (mounted.current)
                    void nav({ to: paths.book, search: slot, replace: true, state });
                }
              : undefined
          }
        />
      )}
      {active === "health" &&
        (recipient.medical ? (
          <Health token={token} onVisit={visit} onStep={onStep} />
        ) : recipient.self ? (
          <div className={styles.stack}>
            <h1>Моё здоровье</h1>
            <section className={`${styles.panel} ${styles.stack}`}>
              <h2>Подключите медкарту</h2>
              <p>
                Здесь появятся результаты и курсы процедур, которые выдаст врач.
                Получите номер в профиле и покажите его в регистратуре вместе с документом.
              </p>
              <div>
                <Button size="xl" view="action" onClick={() => go("profile")}>
                  Перейти в профиль
                </Button>
              </div>
            </section>
          </div>
        ) : (
          <p role="status">Нет доступа к медицинским материалам.</p>
        ))}
      {active === "home" && recipient.medical && (
        <NextStep token={token} onVisit={visit} onStep={onStep} />
      )}
      {(active === "book" || returnToBooking) &&
        (recipient.book || (booking.appointment && recipient.manage) ? (
          <div hidden={returnToBooking}>
            <Booking
              token={token}
              profile={recipient.self ? profile : undefined}
              step={slot ? undefined : booking.step}
              initialChoice={initialChoice}
              initialDoctor={slot ? undefined : booking.doctor}
              appointment={slot ? undefined : booking.appointment}
              onDone={visit}
              onCourses={() => go("health")}
              onProfile={({ publicKey, startsAt }) => {
                if (mounted.current && recipient.self) {
                  void nav({
                    to: paths.profile,
                    search: { doctor: publicKey, start: startsAt },
                    state,
                  });
                }
              }}
            />
          </div>
        ) : (
          <p role="status">Нет права на запись для этого получателя.</p>
        ))}
      {(active === "home" || active === "visits") && (
        <Visits
          token={token}
          mode={id ? "detail" : active}
          name={id ? `appointments/${id}` : undefined}
          onVisit={visit}
          onBook={(doctor, appointment) => {
            if (!mounted.current || !(appointment ? recipient.manage : recipient.book)) return;
            setBooking({ doctor, appointment });
            void nav({ to: paths.book, state });
          }}
        />
      )}
    </PatientShell>
  );
}
