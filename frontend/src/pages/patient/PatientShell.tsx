import { type ReactNode, useEffect, useRef } from "react";

import { Calendar, HeartPulse, House, Person, Stethoscope } from "@gravity-ui/icons";
import { Button, Icon } from "@gravity-ui/uikit";

import { RitmBrand, ThemeSwitcher } from "../../shared/ui";
import { useFamily, useRecipient } from "./family";
import styles from "./PatientShell.module.css";

const sections = [
  { target: "home", label: "Главная", icon: House },
  { target: "book", label: "Записаться", icon: Stethoscope },
  { target: "visits", label: "Мои записи", icon: Calendar },
  { target: "health", label: "Моё здоровье", icon: HeartPulse },
  { target: "profile", label: "Профиль", icon: Person },
] as const;

export type PatientSection = (typeof sections)[number]["target"];

export type PatientShellProps = {
  children: ReactNode;
  active: PatientSection;
  onNavigate: (target: PatientSection) => void;
  displayName: string;
  onLogout: () => void;
};

export function PatientShell({
  children,
  active,
  onNavigate,
  displayName,
  onLogout,
}: PatientShellProps) {
  const { bar } = useFamily();
  const recipient = useRecipient();
  const navigation = useRef<HTMLElement>(null);
  const content = useRef<HTMLElement>(null);

  useEffect(() => {
    if (navigation.current?.contains(document.activeElement)) {
      content.current?.focus();
    }
  }, [active]);

  return (
    <div className={styles.shell}>
      <button type="button" className="skip" onClick={() => content.current?.focus()}>
        Перейти к содержимому
      </button>
      <header className={styles.header}>
        <div className={styles.bar}>
          <RitmBrand />
          <nav ref={navigation} className={styles.nav} aria-label="Кабинет пациента">
            {sections
              .filter(
                ({ target }) =>
                  (target !== "health" || recipient.self || recipient.medical) &&
                  (target !== "book" || recipient.book),
              )
              .map(({ target, label, icon }) => (
                <button
                  key={target}
                  type="button"
                  className={styles.section}
                  aria-current={active === target ? "page" : undefined}
                  onClick={() => onNavigate(target)}
                >
                  <Icon data={icon} size={20} aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
          </nav>
          <div className={styles.account}>
            <bdi className={styles.name} title={displayName}>
              {displayName}
            </bdi>
            <ThemeSwitcher />
            <Button type="button" view="flat" size="xl" onClick={onLogout}>
              Выйти
            </Button>
          </div>
        </div>
      </header>
      <main className={styles.content} ref={content} tabIndex={-1}>
        {bar}
        {children}
      </main>
    </div>
  );
}
