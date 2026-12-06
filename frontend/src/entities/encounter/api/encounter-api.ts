import type {MisApiTypes} from "../../../shared/api/mis";
import {type PrescriptionPage,toPrescriptionPage} from "../../prescription";
import {type ReferralPage,toReferralPage} from "../../referral";
import type {ClinicalRecord, Encounter, EncounterRecordPage} from "../types";

type Operation = keyof MisApiTypes.operations;
type Query<K extends Operation> = NonNullable<
  MisApiTypes.operations[K]["parameters"]["query"]
>;
type Output<K extends Operation> =
  MisApiTypes.operations[K]["responses"][200]["content"]["application/json"];

export type EncounterPageParams = {
  encounter: string;
  pageToken: string | null;
};

export type EncounterEndpoints = {
  encounter: (name: string, signal?: AbortSignal) => Promise<Output<"MIS_GetEncounter">>;
  records: (
    query: Query<"MIS_ListRecords">,
    signal?: AbortSignal,
  ) => Promise<Output<"MIS_ListRecords">>;
  prescriptions: (
    query: Query<"MIS_ListPrescriptions">,
    signal?: AbortSignal,
  ) => Promise<Output<"MIS_ListPrescriptions">>;
  referrals: (
    query: Query<"MIS_ListReferrals">,
    signal?: AbortSignal,
  ) => Promise<Output<"MIS_ListReferrals">>;
};

export type EncounterApi = {
  load: (name: string, signal: AbortSignal) => Promise<Encounter>;
  records: (params: EncounterPageParams, signal: AbortSignal) => Promise<EncounterRecordPage>;
  prescriptions: (params: EncounterPageParams, signal: AbortSignal) => Promise<PrescriptionPage>;
  referrals: (params: EncounterPageParams, signal: AbortSignal) => Promise<ReferralPage>;
};

function requireName(name: string | undefined, kind: string): string {
  if (!name) {
    throw new Error(`Ответ API не содержит имени ресурса «${kind}».`);
  }

  return name;
}

export function toEncounter(
  dto: MisApiTypes.components["schemas"]["v1Encounter"],
): Encounter {
  return {
    name: requireName(dto.name, "приём"),
    appointment: dto.appointment ?? null,
    responsibleDoctor: dto.responsibleDoctor ?? null,
    patient: dto.patient ?? null,
    openedAt: dto.openedAt ?? null,
    closedAt: dto.closedAt ?? null,
    etag: dto.etag ?? null,
  };
}

export function toClinicalRecord(
  dto: MisApiTypes.components["schemas"]["v1Record"],
): ClinicalRecord {
  return {
    name: requireName(dto.name, "запись"),
    encounter: dto.encounter ?? null,
    version: dto.version ?? null,
    author: dto.author ?? null,
    createdAt: dto.createdAt ?? null,
    complaints: dto.complaints ?? null,
    history: dto.history ?? null,
    examination: dto.examination ?? null,
    diagnosis: dto.diagnosis ?? null,
    recommendations: dto.recommendations ?? null,
    correctionReason: dto.correctionReason ?? null,
  };
}

export function toRecordPage(
  dto: MisApiTypes.components["schemas"]["v1ListRecordsResponse"],
): EncounterRecordPage {
  return {
    items: (dto.items ?? []).map(toClinicalRecord),
    nextPageToken: dto.nextPageToken ?? null,
  };
}

function pageQuery(params: EncounterPageParams) {
  return {encounter: params.encounter, pageToken: params.pageToken ?? undefined};
}

export function createEncounterApi(endpoints: EncounterEndpoints): EncounterApi {
  return {
    load: async (name, signal) => toEncounter(await endpoints.encounter(name, signal)),
    records: async (params, signal) =>
      toRecordPage(await endpoints.records(pageQuery(params), signal)),
    prescriptions: async (params, signal) =>
      toPrescriptionPage(await endpoints.prescriptions(pageQuery(params), signal)),
    referrals: async (params, signal) =>
      toReferralPage(await endpoints.referrals(pageQuery(params), signal)),
  };
}
