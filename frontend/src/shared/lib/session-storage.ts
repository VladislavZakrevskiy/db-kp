import { createEffect, createEvent, createStore, sample } from "effector";

import type { Model } from "../api";

export type Session = Model<"Session">;

export const SESSION_KEY = "mis.session.v1";

export const ROLE_NAMES = {
  registrar: "Регистратор",
  doctor: "Врач",
  admin: "Администратор",
};

export type Role = keyof typeof ROLE_NAMES;

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && Object.hasOwn(ROLE_NAMES, value);
}

export function parseSession(value: unknown): Session | null {
  if (typeof value !== "object" || value === null) return null;
  const session = value as Session;
  const staff = session.staff;

  if (
    typeof session.token !== "string" ||
    !session.token ||
    typeof staff !== "object" ||
    staff === null ||
    !isRole(staff.role) ||
    typeof staff.name !== "string" ||
    !staff.name ||
    typeof staff.fullName !== "string" ||
    !staff.fullName
  ) {
    return null;
  }

  return session;
}

export function restoreSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);

    if (raw) {
      const session = parseSession(JSON.parse(raw) as unknown);
      if (session) return session;
    }
  } catch {
  }

  clearStoredSession();
  return null;
}

export function persistSession(session: Session): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
  }
}

export function clearStoredSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
  }
}

export const signedIn = createEvent<Session>();
export const signedOut = createEvent();
export const sessionExpired = createEvent();
export const sessionExpiredDismissed = createEvent();
export const unauthorized = createEvent<string>();

export const $session = createStore<Session | null>(restoreSession());
export const $sessionExpired = createStore(false);

sample({ clock: signedIn, target: $session });
sample({ clock: signedOut, fn: () => null, target: $session });

sample({ clock: signedIn, fn: () => false, target: $sessionExpired });
sample({ clock: sessionExpired, fn: () => true, target: $sessionExpired });
sample({ clock: sessionExpiredDismissed, fn: () => false, target: $sessionExpired });

sample({
  clock: unauthorized,
  source: $session,
  filter: (session, token) => session !== null && session.token === token,
  fn: (): void => undefined,
  target: [signedOut, sessionExpired],
});

const persistSessionFx = createEffect((session: Session | null) => {
  if (session) persistSession(session);
  else clearStoredSession();
});

sample({ clock: $session, target: persistSessionFx });

export function getSessionToken(): string | null {
  return $session.getState()?.token ?? null;
}

export function notifyUnauthorized(): void {
  const token = getSessionToken();
  if (token) unauthorized(token);
}
