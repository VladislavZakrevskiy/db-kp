import type {MisApiTypes} from "../../../shared/api/mis";
import type {Prescription, PrescriptionPage} from "../types";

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
