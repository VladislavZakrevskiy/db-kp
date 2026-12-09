import {
  combine,
  createEvent,
  createStore,
  type Domain,
  type EventCallable,
  sample,
  type Store,
  withRegion,
} from "effector";

import {
  type AppointmentApi,
  type AppointmentModel,
  createAppointmentModel,
} from "../../../entities/appointment";
import type {
  Encounter,
  EncounterApi,
  EncounterModel,
} from "../../../entities/encounter";
import { createEncounterModel } from "../../../entities/encounter/model";
import type {
  Referral,
  ReferralApi,
  ReferralModel,
} from "../../../entities/referral";
import { createReferralModel } from "../../../entities/referral/model";
import type {
  ResultApi,
  ResultModel,
  ResultVersion,
} from "../../../entities/result";
import { createResultModel } from "../../../entities/result/model";
import {
  createEncounterCommandModel,
  type EncounterCommandModel,
  type EncounterCommands,
} from "../../../features/encounter/model";
import {
  createResultsCommandModel,
  type ResultsCommandModel,
  type ResultsCommands,
} from "../../../features/results/model";
import {
  analyticsRefreshed,
  appointmentChanged,
  encounterChanged,
  orderChanged,
  recordSaved,
  resultCreated,
  reviewCreated,
  sessionChanged,
  staffChanged,
  transferChanged,
} from "../../../shared/contracts";
import type { PendingEffectsMap } from "../../../shared/effector/pending";
import { bounds } from "../../../shared/lib";

export type DoctorFilter = {
  doctor: string;
  date: string;
};

export const EMPTY_DOCTOR_FILTER: DoctorFilter = { doctor: "", date: "" };

export type ReferralSelection = {
  name: string;
  version: number | null;
};

export type DoctorPageDeps = {
  appointments: AppointmentApi;
  encounter: EncounterApi;
  referral: ReferralApi;
  result: ResultApi;
  encounterCommands: EncounterCommands;
  resultsCommands: ResultsCommands;
};

export type DoctorPageModel = {
  gate: EventCallable<DoctorFilter>;
  reload: EventCallable<void>;
  reset: EventCallable<void>;
  touch: EventCallable<void>;
  $revision: Store<number>;
  $filter: Store<DoctorFilter>;
  $isPending: Store<boolean>;
  selectEncounter: EventCallable<string | null>;
  openEncounter: EventCallable<string | null>;
  $selectedEncounterName: Store<string | null>;
  $selectedEncounter: Store<Encounter | null>;
  selectReferral: EventCallable<ReferralSelection | null>;
  openReferral: EventCallable<ReferralSelection | null>;
  $selectedReferralName: Store<string | null>;
  $selectedReferralVersion: Store<number | null>;
  $selectedReferral: Store<Referral | null>;
  $resultVersions: Store<ResultVersion[] | null>;
  $currentResult: Store<ResultVersion | null>;
  appointments: AppointmentModel;
  encounter: EncounterModel;
  referral: ReferralModel;
  result: ResultModel;
  encounterCommands: EncounterCommandModel;
  resultsCommands: ResultsCommandModel;
};

export function createDoctorPageModel(
  domain: Domain,
  deps: DoctorPageDeps,
): DoctorPageModel {
  return withRegion(domain, () => {
    const gate = createEvent<DoctorFilter>();
    const reload = createEvent<void>();
    const reset = createEvent<void>();
    const selectEncounter = createEvent<string | null>();
    const openEncounter = createEvent<string | null>();

    const touch = createEvent<void>();
    const $revision = createStore(0);
    sample({
      clock: touch,
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });
    sample({
      clock: [
        appointmentChanged,
        encounterChanged,
        recordSaved,
        resultCreated,
        reviewCreated,
        orderChanged,
        transferChanged,
        staffChanged,
        analyticsRefreshed,
      ],
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });
    sample({
      clock: reset,
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });

    const selectReferral = createEvent<ReferralSelection | null>();
    const openReferral = createEvent<ReferralSelection | null>();

    const $filter = createStore<DoctorFilter>({
      ...EMPTY_DOCTOR_FILTER,
    }).reset(reset);

    sample({ clock: gate, fn: (filter) => ({ ...filter }), target: $filter });

    const appointments = createAppointmentModel(domain, {
      api: deps.appointments,
    });
    const encounterModel = createEncounterModel(domain, deps.encounter);
    const referralModel = createReferralModel(domain, deps.referral);
    const resultModel = createResultModel(domain, deps.result);
    const encounterCommands = createEncounterCommandModel(domain, {
      commands: deps.encounterCommands,
    });
    const resultsCommands = createResultsCommandModel(domain, {
      commands: deps.resultsCommands,
    });

    sample({
      clock: gate,
      fn: ({ doctor, date }) => ({ doctor, ...bounds(date) }),
      target: appointments.gate,
    });

    const $selectedEncounterName = createStore<string | null>(null).reset(reset);
    sample({ clock: selectEncounter, target: $selectedEncounterName });
    sample({ clock: openEncounter, target: selectEncounter });
    sample({
      clock: openEncounter,
      filter: (name): name is string => name !== null,
      target: encounterModel.gate,
    });
    sample({
      clock: openEncounter,
      filter: (name) => name === null,
      fn: () => undefined,
      target: encounterModel.reset,
    });

    const $selectedReferralName = createStore<string | null>(null).reset(reset);
    const $selectedReferralVersion = createStore<number | null>(null).reset(
      reset,
    );

    sample({
      clock: selectReferral,
      fn: (selection) => selection?.name ?? null,
      target: $selectedReferralName,
    });
    sample({
      clock: selectReferral,
      fn: (selection) => selection?.version ?? null,
      target: $selectedReferralVersion,
    });

    const referralSelected = createEvent<ReferralSelection>();
    const referralCleared = createEvent<void>();
    sample({ clock: openReferral, target: selectReferral });
    sample({
      clock: openReferral,
      filter: (selection): selection is ReferralSelection => selection !== null,
      target: referralSelected,
    });
    sample({
      clock: openReferral,
      filter: (selection) => selection === null,
      fn: () => undefined,
      target: referralCleared,
    });
    sample({
      clock: referralSelected,
      fn: (selection) => selection.name,
      target: referralModel.gate,
    });
    sample({
      clock: referralSelected,
      fn: (selection) => ({
        referral: selection.name,
        version: selection.version,
      }),
      target: resultModel.gate,
    });
    sample({
      clock: referralSelected,
      fn: (selection) => selection.name,
      target: resultModel.reviewGate,
    });
    sample({ clock: referralCleared, target: referralModel.reset });
    sample({ clock: referralCleared, target: resultModel.reset });

    const $selectedEncounter = combine(
      $selectedEncounterName,
      encounterModel.detail.$cache,
      (name, cache): Encounter | null => (name ? (cache[name] ?? null) : null),
    );

    const $isPending = combine(
      [
        appointments.$isPending,
        encounterModel.detail.$pending,
        encounterModel.records.$pending,
        encounterModel.prescriptions.$pending,
        encounterModel.referrals.$pending,
        referralModel.detail.$pending,
        referralModel.results.$pending,
        resultModel.results.$pending,
        resultModel.reviews.$pending,
        encounterCommands.$isPending,
        resultsCommands.$isPending,
      ],
      (pendings: Array<boolean | PendingEffectsMap>) =>
        pendings.some((value) =>
          typeof value === "boolean"
            ? value
            : Object.keys(value).length > 0,
        ),
    );

    sample({
      clock: appointmentChanged,
      fn: () => undefined,
      target: appointments.reload,
    });
    sample({
      clock: encounterChanged,
      fn: () => undefined,
      target: appointments.reload,
    });
    sample({
      clock: encounterChanged,
      fn: () => undefined,
      target: encounterModel.invalidate,
    });
    sample({
      clock: recordSaved,
      fn: () => undefined,
      target: encounterModel.invalidate,
    });
    sample({
      clock: orderChanged,
      fn: () => undefined,
      target: encounterModel.invalidate,
    });
    sample({
      clock: resultCreated,
      fn: () => undefined,
      target: [referralModel.invalidate, resultModel.invalidate],
    });
    sample({
      clock: reviewCreated,
      fn: () => undefined,
      target: resultModel.invalidate,
    });
    sample({
      clock: transferChanged,
      fn: () => undefined,
      target: [appointments.reload, referralModel.invalidate],
    });
    sample({
      clock: staffChanged,
      fn: () => undefined,
      target: appointments.reload,
    });
    sample({
      clock: reload,
      fn: () => undefined,
      target: appointments.reload,
    });

    sample({ clock: reset, target: appointments.reset });
    sample({ clock: reset, target: encounterModel.reset });
    sample({ clock: reset, target: referralModel.reset });
    sample({ clock: reset, target: resultModel.reset });
    sample({ clock: reset, target: encounterCommands.reset });
    sample({ clock: reset, target: resultsCommands.reset });

    sample({ clock: sessionChanged, target: reset });

    return {
      gate,
      reload,
      reset,
      touch,
      $revision,
      $filter,
      $isPending,
      selectEncounter,
      openEncounter,
      $selectedEncounterName,
      $selectedEncounter,
      selectReferral,
      openReferral,
      $selectedReferralName,
      $selectedReferralVersion,
      $selectedReferral: referralModel.$referral,
      $resultVersions: resultModel.$versions,
      $currentResult: resultModel.$current,
      appointments,
      encounter: encounterModel,
      referral: referralModel,
      result: resultModel,
      encounterCommands,
      resultsCommands,
    };
  });
}
