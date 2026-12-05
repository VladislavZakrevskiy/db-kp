import { redirect } from "@tanstack/react-router";

import { $session, type Session } from "../model";

export type Role = "registrar" | "doctor" | "admin";

export function isRole(value: unknown): value is Role {
  return value === "registrar" || value === "doctor" || value === "admin";
}

export type SessionGetter = () => Session | null;

type GuardContext = { location: { href: string } };

export function internalPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (!value.startsWith("/") || value.startsWith("//")) return undefined;
  if (value.startsWith("/login")) return undefined;
  return value;
}

export type AccessDecision =
  | { allowed: true }
  | { allowed: false; to: "/login"; next?: string }
  | { allowed: false; to: "/forbidden" };

export function resolveAccess(
  session: Session | null,
  requiredRole: Role | undefined,
  next: string | undefined,
): AccessDecision {
  if (!session) {
    const target = internalPath(next);

    return target === undefined
      ? { allowed: false, to: "/login" }
      : { allowed: false, to: "/login", next: target };
  }

  if (requiredRole === undefined) return { allowed: true };

  return session.staff?.role === requiredRole
    ? { allowed: true }
    : { allowed: false, to: "/forbidden" };
}

export function requireAccess(
  requiredRole?: Role,
  getSession: SessionGetter = () => $session.getState(),
) {
  return ({ location }: GuardContext): void => {
    const decision = resolveAccess(getSession(), requiredRole, location.href);
    if (decision.allowed) return;

    if (decision.to === "/login") {
      throw redirect({
        to: "/login",
        search: decision.next === undefined ? {} : { next: decision.next },
        replace: true,
      });
    }

    throw redirect({ to: "/forbidden", replace: true });
  };
}
