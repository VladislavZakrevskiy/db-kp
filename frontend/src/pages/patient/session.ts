import { createEffect, createEvent, createStore, sample } from "effector";

import type { Model } from "../../shared/api";
import { type PortalProfile, unauthorized } from "./api";

const key = "mis.patient.token";
export type Session = { token: string; profile: PortalProfile; recoveryCode?: string };
export const sessionOpened = createEvent<Session>();
export const passwordChanged = createEvent<{ token: string; next: Session }>();
export const sessionClosed = createEvent<string>();
export const codeSaved = createEvent();
export const profileUpdated = createEvent<{ token: string; profile: PortalProfile }>();
export const $session = createStore<Session | null>(null);
export const $token = createStore(sessionStorage.getItem(key) ?? "");

export function readSession(response: Model<"PortalSession">): Session {
  const { token, profile, recoveryCode } = response;
  if (!token || !profile) throw new Error("Не получены данные сеанса. Войдите заново.");
  return { token, profile, recoveryCode };
}

sample({
  clock: passwordChanged,
  source: $token,
  filter: (current, { token }) => current === token,
  fn: (_, { next }) => next,
  target: sessionOpened,
});
sample({ clock: sessionOpened, target: $session });
sample({ clock: sessionOpened, fn: ({ token }) => token, target: $token });
sample({
  clock: [sessionClosed, unauthorized],
  source: $token,
  filter: (current, expired) => current === expired,
  fn: () => "",
  target: $token,
});
sample({
  clock: $token.updates,
  filter: (token) => !token,
  fn: () => null,
  target: $session,
});
sample({
  clock: $token.updates,
  target: createEffect((token: string) => {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const draft = sessionStorage.key(i);
      if (draft?.startsWith("mis.patient.book.")) sessionStorage.removeItem(draft);
    }
    if (token) sessionStorage.setItem(key, token);
    else sessionStorage.removeItem(key);
  }),
});
sample({
  clock: profileUpdated,
  source: { current: $token, session: $session },
  filter: ({ current }, { token }) => current === token,
  fn: ({ session }, update) => ({ ...session, ...update }),
  target: $session,
});
sample({
  clock: codeSaved,
  source: $session,
  fn: (session) => session && { token: session.token, profile: session.profile },
  target: $session,
});
