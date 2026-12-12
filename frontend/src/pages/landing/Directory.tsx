import { useUnit } from "effector-react";
import { useEffect, useState } from "react";
import { ChevronRight } from "@gravity-ui/icons";
import { Button, Icon, Select } from "@gravity-ui/uikit";

import { useFactoryInstance } from "../../shared/effector/factories";
import { local, today } from "../../shared/lib";
import { createAvailabilityModel, type Doctor } from "./availability";
import { Catalog, Phone } from "./Catalog";
import { cabinetOrigin } from "./content";

function Schedule({ doctor, date }: { doctor: Doctor; date: string }) {
  return (
    <>
      <h3 className="landing-date">{date} · МСК</h3>
      <div className="landing-shifts">
        {doctor.shifts.length === 1 ? "Смена" : "Смены"}
        {doctor.shifts.map(({ start, end }) => (
          <span key={start}>
            <time dateTime={start}>{local(start).slice(11)}</time>–
            <time dateTime={end}>{local(end).slice(11).replace(/^00:00$/, "24:00")}</time>
          </span>
        ))}
      </div>
      <h4 className="landing-times-title">Свободное время</h4>
      {doctor.times.length ? (
        <>
          <p>Выберите время и подтвердите запись в кабинете. До подтверждения время не бронируется.</p>
          <div className="landing-times">
            {doctor.times.map((iso) => {
              const time = local(iso).slice(11);
              const search = new URLSearchParams({ doctor: doctor.key, start: iso });
              return (
                <a key={iso} href={`${cabinetOrigin}/patient/book?${search}`}
                  aria-label={`${time} МСК, ${date} — записаться к врачу: ${doctor.fullName}`}>
                  <time dateTime={iso}>{time}</time>
                </a>
              );
            })}
          </div>
        </>
      ) : (
        <p>На этот день свободного времени нет.</p>
      )}
    </>
  );
}

export function Directory() {
  const model = useFactoryInstance(createAvailabilityModel);
  const [state, dates, selectDate, refresh, reset] = useUnit([
    model.$state,
    model.$dates,
    model.selectDate,
    model.refresh,
    model.reset,
  ]);

  useEffect(() => {
    function reload() {
      if (!document.hidden) refresh(today());
    }
    reload();
    const timer = window.setInterval(reload, 60_000);
    document.addEventListener("visibilitychange", reload);
    return () => {
      reset();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", reload);
    };
  }, [refresh, reset]);

  const dateLabel = dates.find(({ value }) => value === state.date)?.label ?? state.date;
  const [specialty, setSpecialty] = useState("");
  const [selected, setSelected] = useState("");
  const doctors = state.status === "ready" ? state.doctors : [];
  const specialties = new Set(doctors.map((doctor) => doctor.specialty));
  const filter = specialties.has(specialty) ? specialty : "";
  const visible = filter ? doctors.filter((doctor) => doctor.specialty === filter) : doctors;
  const current = selected ? visible.find((doctor) => doctor.key === selected) : visible[0];

  useEffect(() => {
    if (!selected && current) setSelected(current.key);
  }, [selected, current]);

  return (
    <Catalog
      filters={
        <>
          <Select
            aria-label="Дата приёма по Москве"
            size="xl"
            width="max"
            value={[state.date]}
            options={dates.map(({ value, label }) => ({ value, content: label }))}
            onUpdate={([date]) => date && selectDate(date)}
          />
          <Select
            aria-label="Специальность"
            size="xl"
            width="max"
            disabled={!doctors.length}
            value={[filter]}
            options={[
              { value: "", content: "Все специальности" },
              ...Array.from(specialties, (name) => ({ value: name, content: name })),
            ]}
            onUpdate={([value]) => {
              setSpecialty(value ?? "");
              setSelected("");
            }}
          />
        </>
      }
    >
      {state.status === "loading" ? null : visible.length ? (
        <div className="landing-directory">
          <div className="landing-doctors" role="group" aria-label="Выбор врача" key={filter}>
            {visible.map((doctor) => (
              <button
                type="button"
                key={doctor.key}
                aria-pressed={doctor === current}
                aria-controls="doctor-profile"
                onClick={(event) => {
                  setSelected(doctor.key);
                  event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}
              >
                <span>{doctor.specialty}</span>
                <b>{doctor.fullName}</b>
                <Icon data={ChevronRight} size={18} aria-hidden />
              </button>
            ))}
          </div>
          <section className="landing-profile" id="doctor-profile" aria-labelledby="doctor-name">
            <div aria-live="polite" aria-atomic="true">
              {current?.specialty}
              <h2 className="landing-name" id="doctor-name">
                {current?.fullName ?? "У выбранного врача нет смены"}
              </h2>
            </div>
            {!current && <p>Выберите другую дату или другого врача.</p>}
            <Phone />
            {current && <Schedule doctor={current} date={dateLabel} />}
          </section>
        </div>
      ) : (
        <div className="landing-notice">
          <div>
            <p role="status">
              {state.status === "error"
                ? "Не удалось загрузить расписание. Уточните время в регистратуре."
                : "На этот день нет смен врачей. Выберите другую дату."}
            </p>
            {state.status === "error" && (
              <Button view="outlined" size="l" onClick={() => refresh(today())}>
                Повторить
              </Button>
            )}
          </div>
          <Phone />
        </div>
      )}
    </Catalog>
  );
}
