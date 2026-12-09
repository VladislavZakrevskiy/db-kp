import { useNavigate, useSearch } from "@tanstack/react-router";
import type { Domain } from "effector";
import { useUnit } from "effector-react";
import { useEffect, useState } from "react";

import {
  type Appointment,
  appointmentApi,
} from "../../../entities/appointment";
import { createEncounterApi } from "../../../entities/encounter";
import { createReferralApi } from "../../../entities/referral";
import { createResultApi } from "../../../entities/result";
import {
  EncounterWork,
  encounterCommands,
  resultsCommands,
  useLiveList,
} from "../../../features";
import { api } from "../../../shared/api";
import { useFactoryInstance } from "../../../shared/effector/factories";
import { bounds, today, useDraft } from "../../../shared/lib";
import { createDoctorPageModel, type DoctorPageDeps } from "../model";
import "../doctor.css";
import { Day } from "./day";
import { EncounterPanel } from "./encounter";
// eslint-disable-next-line boundaries/dependencies -- pages-local helper, shared не расширяем (FE-14)
import { fullResourceName, shortResourceId } from "../../lib/ids";
import { NowCard } from "./now-card";
import { Queue } from "./queue";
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

const createDoctorModel = (domain: Domain) =>
  createDoctorPageModel(domain, DOCTOR_DEPS);

export type DoctorProps = {
  doctor: string;
};

export function Doctor({ doctor }: DoctorProps) {
  const search = useSearch({ from: "/doctor" });
  const nav = useNavigate();
  const model = useFactoryInstance(createDoctorModel);
  const [
    encounterName,
    referralName,
    selectEncounter,
    selectReferral,
    revision,
    touch,
  ] = useUnit([
    model.$selectedEncounterName,
    model.$selectedReferralName,
    model.selectEncounter,
    model.selectReferral,
    model.$revision,
    model.touch,
  ]);
  const [preferred, setPreferred] = useState("");
  const [starting, setStarting] = useState<Appointment | null>(null);
  const [d, patch] = useDraft({ date: search.date ?? today() });
  const day = useLiveList({
    load: api.appointments,
    query: { doctor, ...bounds(d.date) },
    revision,
  });

  useEffect(() => {
    const encounter = fullResourceName("encounters", search.encounter);
    if (encounter) selectEncounter(encounter);
    const referral = fullResourceName("referrals", search.referral);
    selectReferral(referral === undefined ? null : { name: referral, version: null });
  }, [search.encounter, search.referral, selectEncounter, selectReferral]);

  const handleDate = (date: string) => {
    patch({ date });
    void nav({
      to: "/doctor",
      search: { ...search, date: date || undefined },
      replace: true,
    });
  };

  const handleOpenEncounter = (name: string) => {
    selectEncounter(name);
    void nav({
      to: "/doctor",
      search: { ...search, encounter: shortResourceId("encounters", name) },
      replace: true,
    });
  };

  const handleCloseEncounter = () => {
    selectEncounter(null);
    void nav({
      to: "/doctor",
      search: { ...search, encounter: undefined },
      replace: true,
    });
  };

  const handleOpenPatient = (patient: string) => {
    void nav({
      to: "/doctor",
      search: { ...search, patient: shortResourceId("patients", patient) },
      replace: true,
    });
  };

  const handleClosePatient = () => {
    void nav({
      to: "/doctor",
      search: { ...search, patient: undefined },
      replace: true,
    });
  };

  const handleOpenReferral = (name: string, result?: string) => {
    setPreferred(result ?? "");
    selectReferral({ name, version: null });
    void nav({
      to: "/doctor",
      search: { ...search, referral: shortResourceId("referrals", name) },
      replace: true,
    });
  };

  return (
    <>
      <NowCard
        doctor={doctor}
        items={day.items}
        revision={revision}
        onStart={setStarting}
        onOpenEncounter={handleOpenEncounter}
      />

      <Day
        date={d.date}
        appoint={day}
        onDate={handleDate}
        onStart={setStarting}
        onOpenPatient={handleOpenPatient}
      />

      <StartEncounterDialog
        appointment={starting}
        onClose={() => setStarting(null)}
        onStarted={() => touch()}
      />

      <EncounterPanel
        doctor={doctor}
        revision={revision}
        onSaved={touch}
        onOpenEncounter={handleOpenEncounter}
        onReferral={handleOpenReferral}
        onPatient={handleOpenPatient}
      />
      {encounterName && (
        <EncounterWork
          key={encounterName}
          name={encounterName}
          doctor={doctor}
          revision={revision}
          onSaved={touch}
          onReferral={handleOpenReferral}
          onPatient={handleOpenPatient}
          onClose={handleCloseEncounter}
        />
      )}

      <Queue
        doctor={doctor}
        referral={referralName ?? undefined}
        preferred={preferred}
        patient={fullResourceName("patients", search.patient)}
        revision={revision}
        onSaved={touch}
        onOpenReferral={handleOpenReferral}
        onOpenEncounter={handleOpenEncounter}
        onClosePatient={handleClosePatient}
      />
    </>
  );
}
