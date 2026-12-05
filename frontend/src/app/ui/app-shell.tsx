import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Bars } from "@gravity-ui/icons";
import { Button, Label, Popover } from "@gravity-ui/uikit";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useUnit } from "effector-react";
import { $session, signedOut } from "../auth";

const ROLE_NAMES: Record<string, string> = {
  registrar: "Регистратор",
  doctor: "Врач",
  admin: "Администратор",
};

const ROLE_PATHS: Record<string, string> = {
  registrar: "/registrar",
  doctor: "/doctor",
  admin: "/admin",
};

function NavLinks({
  authed,
  workspace,
  onGo,
  hideAbout = false,
}: {
  authed: boolean;
  workspace?: string;
  onGo: (path: string) => void;
  hideAbout?: boolean;
}) {
  return (
    <>
      {authed && workspace && (
        <Button view="flat" size="s" onClick={() => onGo(workspace)}>
          Рабочее место
        </Button>
      )}
      {authed && (
        <Button view="flat" size="s" onClick={() => onGo("/cabinet")}>
          Личный кабинет
        </Button>
      )}
      {!hideAbout && (
        <Button view="flat" size="s" onClick={() => onGo("/")}>
          О системе
        </Button>
      )}
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const session = useUnit($session);
  const nav = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const role = session?.staff?.role ?? "";
  const workspace = ROLE_PATHS[role];

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      document.getElementById("shell-menu-button")?.focus();
    };

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const go = (path: string) => {
    setMenuOpen(false);
    void nav({ to: path });
  };
  const leave = () => {
    setMenuOpen(false);
    signedOut();
    void nav({ to: "/", replace: true });
  };

  return (
    <div className="shell">
      <a className="skip" href="#main">
        К содержимому
      </a>

      <header className="shell-head">
        <div className="wrap">
          <a
            className="shell-brand"
            href="/"
            onClick={(e) => {
              e.preventDefault();
              go("/");
            }}
          >
            <span className="mark" aria-hidden="true">
              +
            </span>
            Амбулатория
          </a>

          <nav className="shell-nav" aria-label="Навигация">
            <NavLinks
              authed={Boolean(session)}
              workspace={workspace}
              hideAbout={location.pathname.startsWith("/admin")}
              onGo={go}
            />
          </nav>

          <div className="shell-user">
            {session ? (
              <>
                <div className="who">
                  <b>{session.staff?.fullName}</b>
                  <span>
                    {ROLE_NAMES[role] ?? role}
                    {session.staff?.specialty ? (
                      <span className="who-specialty">
                        {" · "}
                        {session.staff.specialty}
                      </span>
                    ) : null}
                  </span>
                </div>
                <span className="shell-state">
                  <Label
                    theme={role === "admin" ? "warning" : role === "doctor" ? "success" : "info"}
                    size="s"
                  >
                    {session.staff?.active ? "Активен" : "Отключён"}
                  </Label>
                </span>
                <Button className="shell-logout" view="flat" size="s" onClick={leave}>
                  Выйти
                </Button>
              </>
            ) : (
              <Button view="action" size="s" onClick={() => void nav({ to: "/login" })}>
                Войти
              </Button>
            )}

            <Popover
              open={menuOpen}
              onOpenChange={setMenuOpen}
              placement="bottom-end"
              content={
                <nav id="shell-menu" className="shell-menu" aria-label="Навигация">
                  <NavLinks
              authed={Boolean(session)}
              workspace={workspace}
              hideAbout={location.pathname.startsWith("/admin")}
              onGo={go}
            />
                  {session && (
                    <Button view="flat" size="s" onClick={leave}>
                      Выйти
                    </Button>
                  )}
                </nav>
              }
            >
              <Button
                id="shell-menu-button"
                className="shell-menu-button"
                view="flat"
                size="s"
                aria-label="Меню"
                aria-expanded={menuOpen}
                aria-controls="shell-menu"
              >
                <Bars width={18} height={18} aria-hidden="true" />
              </Button>
            </Popover>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="shell-main">
        {children}
      </main>

      <footer className="shell-foot">
        <div className="wrap">
          <span>Учебный стенд МИС амбулаторного приёма · синтетические данные</span>
          <span className="tech">PostgreSQL 17 · gRPC · Gravity UI</span>
        </div>
      </footer>
    </div>
  );
}
