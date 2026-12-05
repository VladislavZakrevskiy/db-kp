import { useEffect, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useUnit } from "effector-react";
import { $session } from "./auth";
import { AppShell } from "./ui";

export function Guarded({ children }: { children: ReactNode }) {
  const session = useUnit($session);
  const nav = useNavigate();
  useEffect(() => {
    if (!session) void nav({ to: "/login", replace: true });
  }, [session, nav]);

  if (!session) return null;
  return <AppShell>{children}</AppShell>;
}
