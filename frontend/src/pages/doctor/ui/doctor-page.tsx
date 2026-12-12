import { useBlocker, useNavigate, useSearch } from "@tanstack/react-router";
import type { Domain } from "effector";
import { useUnit } from "effector-react";
import { Button } from "@gravity-ui/uikit";
import { useEffect, useRef, useState } from "react";

import { type Appointment, appointmentApi, isInProgress } from "../../../entities/appointment";
import { createEncounterApi } from "../../../entities/encounter";
import { createReferralApi } from "../../../entities/referral";
import { createResultApi } from "../../../entities/result";
import {
  Results,
  encounterCommands,
  resultsCommands,
  useLiveList,
  useLiveRead,
} from "../../../features";
import { api } from "../../../shared/api";
import { useFactoryInstance } from "../../../shared/effector/factories";
import { bounds, collect, today, useAction } from "../../../shared/lib";
import { Confirm, Notice } from "../../../shared/ui";
import { createDoctorPageModel, type DoctorPageDeps } from "../model";
import { VisitSkeleton } from "./loading";
import { Day } from "./day";
import { EncounterPanel } from "./encounter";
// eslint-disable-next-line boundaries/dependencies -- pages-local helper, shared не расширяем (FE-14)
import { fullResourceName, shortResourceId } from "../../lib/ids";
import { Chart, Queue } from "./queue";
import type { VisitDraft } from "./protocol";
import { StartEncounterDialog } from "./start-encounter-dialog";

const ENCOUNTER_API = createEncounterApi({
  encounter: api.encounter,
  records: api.records,
  prescriptions: api.prescriptions,
  referrals: api.referrals,
});

const REFERRAL_API = createReferralApi({
  referral: api.referral,
  results: api.results,
});

const RESULT_API = createResultApi({
  results: api.results,
  reviews: api.reviews,
});

const DOCTOR_DEPS: DoctorPageDeps = {
  appointments: appointmentApi,
  encounter: ENCOUNTER_API,
  referral: REFERRAL_API,
  result: RESULT_API,
  encounterCommands,
  resultsCommands,
};

const createDoctorModel = (domain: Domain) => createDoctorPageModel(domain, DOCTOR_DEPS);

export type DoctorProps = {
  doctor: string;
};

export function Doctor({ doctor }: DoctorProps) {
  const search = useSearch({ from: "/doctor" });
  const nav = useNavigate();
  const model = useFactoryInstance(createDoctorModel);
  const [encounterName, referralName, selectEncounter, selectReferral, revision, touch] = useUnit([
    model.$selectedEncounterName,
    model.$selectedReferralName,
    model.selectEncounter,
    model.selectReferral,
    model.$revision,
    model.touch,
  ]);
  const [preferred, setPreferred] = useState("");
  const [starting, setStarting] = useState<Appointment | null>(null);
  const date = search.date ?? today();
  const day = useLiveList({
    load: api.appointments,
    query: { doctor, ...bounds(date) },
    revision,
  });
  const encounters = useLiveList({ load: api.encounters, query: { doctor }, revision });
  const [section, setSection] = useState({ visit: "", tab: "protocol" });
  const patient = fullResourceName("patients", search.patient);
  const [drafts] = useState(() => new Map<string, VisitDraft>());
  const resume = useAction();
  const [resuming, setResuming] = useState<string>();
  const editor = useRef<HTMLElement>(null);
  const queue = useRef<HTMLElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const initial = useRef(!search.encounter && !search.patient && !search.referral);
  const current = useLiveRead(
    encounterName,
    (signal) => api.encounter(encounterName ?? "", signal),
    revision,
  );
  const slot = day.items.find((a) => a.name === current.data?.appointment);
  const hasDetail = Boolean(encounterName || referralName || patient);
  const alongside = patient && !referralName && patient === current.data?.patient;
  const opening =
    resume.busy ||
    (initial.current && (day.loading || encounters.loading)) ||
    Boolean(search.encounter || search.referral);

  useEffect(() => {
    selectEncounter(fullResourceName("encounters", search.encounter) ?? null);
    const referral = fullResourceName("referrals", search.referral);
    selectReferral(referral ? { name: referral, version: null } : null);
  }, [search.encounter, search.referral, selectEncounter, selectReferral]);

  useEffect(() => {
    if (!initial.current || day.loading || encounters.loading) return;
    initial.current = false;
    if (hasDetail || !window.matchMedia("(min-width: 1050px)").matches) return;
    const active = day.items.find((a) => a.patient && isInProgress(a.status));
    const visit =
      active && encounters.items.find((e) => e.appointment === active.name && !e.closedAt);
    if (visit?.name) {
      void nav({
        to: "/doctor",
        search: { ...search, encounter: shortResourceId("encounters", visit.name) },
        replace: true,
      });
    }
  }, [day.items, day.loading, encounters.items, encounters.loading, hasDetail, nav, search]);

  useEffect(() => {
    if (hasDetail) {
      const pane = alongside ? queue.current : editor.current;
      if (origin.current || patient || referralName) pane?.focus();
      if (pane) pane.scrollTop = 0;
    } else if (origin.current) {
      if (origin.current.isConnected) origin.current.focus();
      else queue.current?.focus();
      origin.current = null;
    }
  }, [hasDetail, encounterName, referralName, patient, alongside]);

  const exit = useBlocker({
    shouldBlockFn: ({ next }) =>
      drafts.size > 0 && next.pathname !== "/doctor" && next.pathname !== "/login",
    enableBeforeUnload: () => drafts.size > 0,
    withResolver: true,
  });

  function navigate(detail: { encounter?: string; referral?: string; patient?: string }) {
    initial.current = false;
    if (
      document.activeElement instanceof HTMLElement &&
      queue.current?.contains(document.activeElement)
    ) {
      origin.current = document.activeElement;
    }
    void nav({ to: "/doctor", search: { date: search.date, ...detail }, replace: true });
  }

  function openEncounter(name: string) {
    navigate({ encounter: shortResourceId("encounters", name) });
  }

  function continueVisit(appointment: Appointment) {
    const match = encounters.items.find((e) => e.appointment === appointment.name && !e.closedAt);
    if (match?.name) return openEncounter(match.name);
    setResuming(appointment.name);
    resume.run(async () => {
      const visits = await collect(
        (pageToken, s) =>
          api.encounters(
            {
              doctor,
              patient: appointment.patient,
              pageToken,
              pageSize: 100,
            },
            s,
          ),
        new AbortController().signal,
      );
      const visit = visits.find((e) => e.appointment === appointment.name && !e.closedAt);
      if (!visit?.name)
        throw new Error(
          "Открытый приём не найден. Обновите записи или проверьте переданную работу.",
        );
      openEncounter(visit.name);
    });
  }

  function openReferral(name: string, result?: string, encounter?: string) {
    setPreferred(result ?? "");
    navigate({ referral: shortResourceId("referrals", name), encounter });
  }

  const chart = patient && (
    <Chart
      patient={patient}
      revision={revision}
      close={() => navigate({ encounter: search.encounter, referral: search.referral })}
    />
  );

  return (
    <div className="dr-workspace">
      <div className="dr-split" data-detail={hasDetail} data-chart={Boolean(alongside)}>
        <aside className="dr-queue" aria-label="Очередь врача" tabIndex={-1} ref={queue}>
          <div hidden={Boolean(alongside)}>
            <Queue
              doctor={doctor}
              revision={revision}
              appointments={day.items}
              appointmentsLoading={day.loading}
              encounters={encounters}
              selected={encounterName ?? undefined}
              onSaved={touch}
              onOpenEncounter={openEncounter}
              onOpenReferral={openReferral}
            >
              <Notice error={resume.error} />
              <Day
                date={date}
                appoint={day}
                selected={current.data?.appointment}
                resuming={resume.busy ? resuming : undefined}
                onDate={(value) => {
                  initial.current = false;
                  void nav({ to: "/doctor", search: { ...search, date: value }, replace: true });
                }}
                onStart={setStarting}
                onResume={continueVisit}
                onOpenPatient={(name) => navigate({ patient: shortResourceId("patients", name) })}
              />
            </Queue>
          </div>
          {alongside && chart}
        </aside>
        <section
          className="dr-detail"
          ref={editor}
          tabIndex={-1}
          aria-label="Рабочая область врача"
        >
          {!hasDetail && opening && <VisitSkeleton stage="opening" />}
          {!hasDetail && !opening && (
            <p className="dr-empty">Выберите запись, приём или исследование в очереди.</p>
          )}
          {patient && !alongside && chart}
          {referralName && !patient && (
            <>
              <Button view="flat" onClick={() => navigate({ encounter: search.encounter })}>
                {search.encounter ? "К приёму" : "К очереди"}
              </Button>
              <Results
                key={`${referralName}:${preferred}`}
                name={referralName}
                preferred={preferred}
                doctor={doctor}
                revision={revision}
                onSaved={touch}
              />
            </>
          )}
          {encounterName && (
            <div hidden={Boolean(referralName || (patient && !alongside))}>
              <div className="dr-row">
                <Button view="flat" onClick={() => navigate({})}>
                  К очереди
                </Button>
                <Button view="flat-secondary" onClick={touch}>
                  Перечитать приём
                </Button>
              </div>
              <Notice error={current.error} />
              {current.loading && <VisitSkeleton />}
              {current.data && (
                <EncounterPanel
                  key={encounterName}
                  doctor={doctor}
                  name={encounterName}
                  encounter={current.data}
                  slot={slot}
                  revision={revision}
                  drafts={drafts}
                  onSaved={touch}
                  tab={section.visit === encounterName ? section.tab : "protocol"}
                  onTab={(tab) => setSection({ visit: encounterName, tab })}
                  onReferral={(name) => openReferral(name, undefined, search.encounter)}
                  onPatient={(name) =>
                    navigate({
                      encounter: search.encounter,
                      patient: shortResourceId("patients", name),
                    })
                  }
                />
              )}
            </div>
          )}
        </section>
      </div>
      {exit.status === "blocked" && (
        <Confirm
          open
          title="Уйти из кабинета?"
          confirmLabel="Уйти без сохранения"
          onClose={exit.reset}
          onConfirm={exit.proceed}
        >
          Несохранённые черновики приёмов будут удалены.
        </Confirm>
      )}
      <StartEncounterDialog
        appointment={starting && day.items.includes(starting) ? starting : null}
        onClose={() => setStarting(null)}
        onStarted={(name) => {
          touch();
          openEncounter(name);
        }}
      />
    </div>
  );
}
