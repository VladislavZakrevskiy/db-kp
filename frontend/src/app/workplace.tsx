import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useUnit } from "effector-react";
import { $session, isRole } from "./auth";
import { AppShell, Page } from "./ui";
import { Registrar, Doctor, AdminPage } from "./lazy-pages";
import { AdminPending } from "../pages/admin/ui/loading";
import { DoctorPending } from "../pages/doctor/ui/loading";
import { RegistrarPending } from "../pages/registrar/ui/loading";

const ROLES = {
  registrar: "Регистратура",
  doctor: "Кабинет врача",
  admin: "Администрирование",
} as const;

type Role = keyof typeof ROLES;

const pending = { admin: AdminPending, doctor: DoctorPending, registrar: RegistrarPending };

export function Workplace({ role }: { role?: Role }) {
  const session = useUnit($session);
  const nav = useNavigate();
  const roleValue = session?.staff?.role;
  const active = isRole(roleValue) ? roleValue : undefined;

  useEffect(() => {
    if (active && active !== role) {
      void nav({ to: `/${active}`, replace: true });
      return;
    }

    if (!session) void nav({ to: "/login", replace: true });
  }, [active, role, session, nav]);

  if (!session || !active || active !== role) return null;

  const staff = session.staff;
  if (!staff) return null;
  const Pending = pending[active];

  return (
    <AppShell>
      <div className="workplace">
        {active !== "admin" && (
          <h1 className="workplace-title">{ROLES[active]}</h1>
        )}
        <Page key={staff.name} fallback={<Pending />}>
          {active === "registrar" ? (
            <Registrar />
          ) : active === "doctor" ? (
            <Doctor doctor={staff.name ?? ""} />
          ) : (
            <AdminPage />
          )}
        </Page>
      </div>
    </AppShell>
  );
}
