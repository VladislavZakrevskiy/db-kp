import type {MisApiTypes} from "../../../shared/api/mis";
import type {Prescription, PrescriptionPage} from "../types";

type Operation = keyof MisApiTypes.operations;
type Query<K extends Operation> = NonNullable<
  MisApiTypes.operations[K]["parameters"]["query"]
>;
type Output<K extends Operation> =
  MisApiTypes.operations[K]["responses"][200]["content"]["application/json"];

export type PrescriptionPageParams = {
  encounter: string;
  pageToken: string | null;
};

export type PrescriptionEndpoints = {
  list: (
    query: Query<"MIS_ListPrescriptions">,
    signal?: AbortSignal,
  ) => Promise<Output<"MIS_ListPrescriptions">>;
};

export type PrescriptionApi = {
  list: (params: PrescriptionPageParams, signal: AbortSignal) => Promise<PrescriptionPage>;
};

export function toPrescription(
  dto: MisApiTypes.components["schemas"]["v1Prescription"],
): Prescription {
  if (!dto.name) {
    throw new Error("Ответ API не содержит имени ресурса «назначение».");
  }

  return {
    name: dto.name,
    encounter: dto.encounter ?? null,
    author: dto.author ?? null,
    createdAt: dto.createdAt ?? null,
    text: dto.text ?? null,
    cancelledAt: dto.cancelledAt ?? null,
    cancelReason: dto.cancelReason ?? null,
    etag: dto.etag ?? null,
  };
}

export function toPrescriptionPage(
  dto: MisApiTypes.components["schemas"]["v1ListPrescriptionsResponse"],
): PrescriptionPage {
  return {
    items: (dto.items ?? []).map(toPrescription),
    nextPageToken: dto.nextPageToken ?? null,
  };
}

export function createPrescriptionApi(endpoints: PrescriptionEndpoints): PrescriptionApi {
  return {
    list: async (params, signal) =>
      toPrescriptionPage(
        await endpoints.list(
          {encounter: params.encounter, pageToken: params.pageToken ?? undefined},
          signal,
        ),
      ),
  };
}
