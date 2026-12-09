import { type ReactNode, useId } from "react";
import { Button, Label } from "@gravity-ui/uikit";
import { useNavigate } from "@tanstack/react-router";
import {
  ArrowRight,
  ChartLine,
  Clock,
  ListCheck,
  Lock,
  Person,
} from "@gravity-ui/icons";
import type { Staff } from "../../../entities/staff";
import { fmt } from "../../../shared/lib";
import { Empty, StatusPill } from "../../../shared/ui";
import styles from "../cabinet.module.css";
import { ROLE_NAMES } from "./roles";

export function CabinetCard({
  title,
  caption,
  icon,
  aside,
  className = styles.span4,
  children,
}: {
  title: string;
  caption?: string;
  icon?: ReactNode;
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();

  return (
    <section
      className={`${className} ${styles.panelCard}`}
      aria-labelledby={id}
    >
      <header>
        <div>
          <h2 id={id}>{title}</h2>
          {caption && <p className={styles.caption}>{caption}</p>}
        </div>
        {aside ?? icon}
      </header>
      {children}
    </section>
  );
}

export function ProfileCard({
  staff,
  role,
}: {
  staff: Staff;
  role: string;
}) {
  return (
    <CabinetCard
      title="Профиль"
      icon={<Person width={18} height={18} className={styles.icon} />}
    >
      <dl className={styles.metaList}>
        <div>
          <dt>ФИО</dt>
          <dd>{staff.fullName}</dd>
        </div>
        <div>
          <dt>Логин</dt>
          <dd>{staff.login}</dd>
        </div>
        <div>
          <dt>Роль</dt>
          <dd>{ROLE_NAMES[role] ?? role}</dd>
        </div>
        <div>
          <dt>Специальность</dt>
          <dd>{staff.specialty || "—"}</dd>
        </div>
        <div>
          <dt>Состояние</dt>
          <dd>
            <StatusPill entity="staff" value={staff.active !== false} />
          </dd>
        </div>
      </dl>
    </CabinetCard>
  );
}

export function ShiftCard({
  role,
  dayLabel,
  intervals,
  dayTotal,
  loading,
  error,
  publishedAt,
  onOpen,
}: {
  role: string;
  dayLabel: string;
  intervals: string[];
  dayTotal?: number;
  loading: boolean;
  error?: string;
  publishedAt?: string;
  onOpen: () => void;
}) {
  return (
    <CabinetCard
      title="Смена сегодня"
      caption={dayLabel}
      icon={<Clock width={18} height={18} className={styles.icon} />}
    >
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {loading ? (
        <p className="hint">Загрузка смены…</p>
      ) : role === "registrar" ? (
        <>
          <dl className={styles.metaList}>
            <div>
              <dt>Записей на день</dt>
              <dd>
                {dayTotal === undefined ? "итог неизвестен" : dayTotal}
              </dd>
            </div>
            <div>
              <dt>Интервалов смен</dt>
              <dd>{intervals.length || "не опубликованы"}</dd>
            </div>
          </dl>
          <div className={styles.cardAction}>
            <Button view="flat" size="s" onClick={onOpen}>
              {intervals.length ? "Открыть расписание" : "Опубликовать смену"}
            </Button>
          </div>
        </>
      ) : role === "admin" ? (
        publishedAt ? (
          <>
            <dl className={styles.metaList}>
              <div>
                <dt>Публикация</dt>
                <dd>
                  <Label theme="success" size="s">
                    Витрины опубликованы
                  </Label>
                </dd>
              </div>
              <div>
                <dt>Обновлено</dt>
                <dd>{fmt(publishedAt)}</dd>
              </div>
            </dl>
            <div className={styles.cardAction}>
              <Button view="flat" size="s" onClick={onOpen}>
                Открыть аналитику
              </Button>
            </div>
          </>
        ) : (
          <Empty
            title="Витрины не публиковались"
            action={{ label: "Открыть аналитику", onClick: onOpen }}
          />
        )
      ) : intervals.length > 0 ? (
        <ul className={styles.intervals}>
          {intervals.map((interval) => (
            <li key={interval}>{interval}</li>
          ))}
        </ul>
      ) : (
        <Empty
          title="Смена не опубликована"
          description="Интервалы приёма на сегодня не заданы."
          action={{ label: "Смотреть расписание", onClick: onOpen }}
        />
      )}
    </CabinetCard>
  );
}

export function QuickActions({ role }: { role: string }) {
  const nav = useNavigate();

  return (
    <CabinetCard
      title="Быстрые действия"
      className={styles.span12}
      icon={<ArrowRight width={18} height={18} className={styles.icon} />}
    >
      <div className={styles.quickGrid}>
        <Button
          view="outlined"
          size="l"
          width="max"
          className={styles.quickButton}
          onClick={() => void nav({ to: "/" })}
        >
          <span className={styles.quickBody}>
            <Lock width={16} height={16} className={styles.icon} />
            <b>О системе</b>
            <span>Контуры доступа и данные</span>
          </span>
        </Button>
      </div>

      <div className={styles.chips}>
        <Label theme="utility" size="s">
          <Clock width={12} height={12} /> МСК
        </Label>
        <Label theme="success" size="s">
          <ListCheck width={12} height={12} />{" "}
          {role === "doctor" ? "Врач" : "Сотрудник"}
        </Label>
        {role === "admin" && (
          <Label theme="warning" size="s">
            <ChartLine width={12} height={12} /> Публикация витрин
          </Label>
        )}
      </div>
    </CabinetCard>
  );
}
