import type {MisApiTypes} from "../../../shared/api/mis";
import {type ResultPage,toResultPage} from "../../result";
import type {Referral, ReferralPage} from "../types";

type Operation = keyof MisApiTypes.operations;
type Query<K extends Operation> = NonNullable<
  MisApiTypes.operations[K]["parameters"]["query"]
>;
type Output<K extends Operation> =
  MisApiTypes.operations[K]["responses"][200]["content"]["application/json"];

export type ReferralResultsParams = {
  referral: string;
  pageToken: string | null;
};

export type ReferralEndpoints = {
  referral: (name: string, signal?: AbortSignal) => Promise<Output<"MIS_GetReferral">>;
  results: (
    query: Query<"MIS_ListResults">,
    signal?: AbortSignal,
  ) => Promise<Output<"MIS_ListResults">>;
};

export type ReferralApi = {
  load: (name: string, signal: AbortSignal) => Promise<Referral>;
  results: (params: ReferralResultsParams, signal: AbortSignal) => Promise<ResultPage>;
};

export function toReferral(
  dto: MisApiTypes.components["schemas"]["v1Referral"],
): Referral {
  if (!dto.name) {
    throw new Error("Ответ API не содержит имени ресурса «направление».");
  }

  return {
    name: dto.name,
    encounter: dto.encounter ?? null,
    responsibleDoctor: dto.responsibleDoctor ?? null,
    author: dto.author ?? null,
    createdAt: dto.createdAt ?? null,
    study: dto.study ?? null,
    cancelledAt: dto.cancelledAt ?? null,
    cancelReason: dto.cancelReason ?? null,
    etag: dto.etag ?? null,
  };
}

export function toReferralPage(
  dto: MisApiTypes.components["schemas"]["v1ListReferralsResponse"],
): ReferralPage {
  return {
    items: (dto.items ?? []).map(toReferral),
    nextPageToken: dto.nextPageToken ?? null,
  };
}

export function createReferralApi(endpoints: ReferralEndpoints): ReferralApi {
  return {
    load: async (name, signal) => toReferral(await endpoints.referral(name, signal)),
    results: async (params, signal) =>
      toResultPage(
        await endpoints.results(
          {referral: params.referral, pageToken: params.pageToken ?? undefined},
          signal,
        ),
      ),
  };
}
