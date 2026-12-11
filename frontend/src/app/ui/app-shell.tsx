import { useState, type ReactNode } from "react";

import {
  ArrowRightArrowLeft,
  Bars,
  Calendar,
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  ClockArrowRotateLeft,
  Database,
  Person,
  Persons,
  Stethoscope,
} from "@gravity-ui/icons";
import { Button, DropdownMenu, Icon, Text } from "@gravity-ui/uikit";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useUnit } from "effector-react";

import { RitmBrand, RitmMark, ThemeSwitcher } from "../../shared/ui";
import { $session, isRole, signedOut } from "../auth";

const workplaces = {
  admin: [
    { href: "/admin/staff", title: "Сотрудники", icon: Persons },
    { href: "/admin/transfers", title: "Передача", icon: ArrowRightArrowLeft },
    { href: "/admin/audit", title: "Аудит", icon: ClockArrowRotateLeft },
    { href: "/admin/snapshots", title: "Витрины", icon: Database },
    { href: "/admin/analytics", title: "Аналитика", icon: ChartColumn },
  ],
  doctor: [{ href: "/doctor", title: "Кабинет врача", icon: Stethoscope }],
  registrar: [{ href: "/registrar", title: "Регистратура", icon: Calendar }],
};
const roles = { admin: "Администратор", doctor: "Врач", registrar: "Регистратор" };
const profile = { href: "/cabinet", title: "Личный кабинет", icon: Person };

export function AppShell({ children }: { children: ReactNode }) {
  const staff = useUnit($session)?.staff;
  const navigate = useNavigate();
  const location = useLocation();
  const [compact, setCompact] = useState(() => window.innerWidth < 1200);
  const [menuOpen, setMenuOpen] = useState(false);
  const role = staff?.role;
  if (!staff || !isRole(role)) return null;

  const active = location.pathname === "/admin"
    ? new URLSearchParams(location.searchStr).get("tab") === "analytics" ? "/admin/analytics" : "/admin/staff"
    : location.pathname;
  const links = [...workplaces[role], profile];
  const toggleLabel = compact ? "Развернуть меню" : "Свернуть меню";

  function leave() {
    signedOut();
    void navigate({ to: "/", replace: true });
  }

  return (
    <>
      <a className="skip" href="#main">К содержимому</a>
      <div className="shell">
        <nav className="shell-rail" aria-label="Разделы" data-compact={compact}>
          <div className="shell-logo">
            {compact ? <RitmMark width={26} height={26} /> : <RitmBrand />}
          </div>
          {links.map(({ href, title, icon }) => (
            <Button
              key={href}
              href={href}
              title={title}
              aria-label={title}
              aria-current={active === href ? "page" : undefined}
              selected={active === href}
              view="flat"
              size="xl"
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault();
                if (active !== href) void navigate({ to: href });
              }}
            >
              <Icon data={icon} size={18} />
              {!compact && title}
            </Button>
          ))}
          <Button
            title={toggleLabel}
            aria-label={toggleLabel}
            aria-expanded={!compact}
            view="flat-secondary"
            size="l"
            onClick={() => setCompact(!compact)}
          >
            <Icon data={compact ? ChevronRight : ChevronLeft} />
          </Button>
        </nav>
        <div className="shell-content">
          <header className="shell-head">
            <div className="shell-mobile">
              <DropdownMenu
                icon={<Icon data={Bars} size={20} />}
                open={menuOpen}
                onOpenToggle={setMenuOpen}
                defaultSwitcherProps={{
                  view: "flat",
                  "aria-label": "Меню",
                  "aria-haspopup": "menu",
                  "aria-expanded": menuOpen,
                }}
                size="l"
                items={links.map(({ href, title, icon }) => ({
                  text: title,
                  iconStart: <Icon data={icon} />,
                  selected: active === href,
                  action: () => { if (active !== href) void navigate({ to: href }); },
                }))}
              />
              <RitmBrand />
            </div>
            <Text className="shell-role" color="secondary">
              {roles[role]}{staff.specialty && ` · ${staff.specialty}`}
            </Text>
            <div className="shell-user">
              <Text ellipsis className="shell-name">{staff.fullName}</Text>
              <ThemeSwitcher />
              <Button view="flat-secondary" onClick={leave}>Выйти</Button>
            </div>
          </header>
          <main className="shell-main" id="main" tabIndex={-1}>{children}</main>
        </div>
      </div>
    </>
  );
}
