import { type ReactNode, useId } from "react";
import { Button, Label } from "@gravity-ui/uikit";
import { useNavigate } from "@tanstack/react-router";

import type { Staff } from "../../../entities/staff";
import { signedOut } from "../../../shared/lib";
import { StatusPill } from "../../../shared/ui";
import styles from "../cabinet.module.css";
import { ROLE_NAMES } from "./roles";

export function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.section} aria-labelledby={id}>
      <div className={styles.heading}>
        <h2 id={id}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Profile({ staff }: { staff: Staff }) {
  const nav = useNavigate();
  const role = staff.role ?? "";
  return (
    <div>
      <Section title="Профиль" aside={<StatusPill entity="staff" value={staff.active !== false} />}>
        <p className={styles.name}>{staff.fullName}</p>
        <dl className={styles.facts}>
          <div>
            <dt>Логин</dt>
            <dd>{staff.login}</dd>
          </div>
          {staff.specialty && (
            <div>
              <dt>Специальность</dt>
              <dd>{staff.specialty}</dd>
            </div>
          )}
        </dl>
      </Section>
      <Section
        title="Безопасность"
        aside={
          <Label theme="success" size="s">
            Сессия активна
          </Label>
        }
      >
        <dl className={styles.facts}>
          <div>
            <dt>Роль</dt>
            <dd>{ROLE_NAMES[role] ?? role}</dd>
          </div>
          <div>
            <dt>Карта пациента</dt>
            <dd>{role === "doctor" ? "Только по действующему основанию" : "Доступ запрещён"}</dd>
          </div>
        </dl>
        <div className={styles.actions}>
          <Button
            view="outlined"
            onClick={() => {
              signedOut();
              window.location.replace("/");
            }}
          >
            Выйти
          </Button>
          <Button view="flat" onClick={() => void nav({ to: "/about" })}>
            О системе
          </Button>
        </div>
      </Section>
    </div>
  );
}
