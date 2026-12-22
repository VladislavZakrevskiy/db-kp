import { api } from "../../../shared/api";
import type { ApiBody } from "../../../shared/api/mis";
import { withRequestId } from "../../../shared/lib";

export const encounterCommands = {
  saveRecord: (body: ApiBody<"MIS_CreateRecord">) =>
    withRequestId("CreateRecord", body, (request) => api.createRecord(request)),
  complete: api.complete,
  createPrescription: (body: ApiBody<"MIS_CreatePrescription">) =>
    withRequestId("CreatePrescription", body, (request) =>
      api.createPrescription(request),
    ),
  cancelPrescription: api.cancelPrescription,
  createReferral: (body: ApiBody<"MIS_CreateReferral">) =>
    withRequestId("CreateReferral", body, (request) =>
      api.createReferral(request),
    ),
  cancelReferral: api.cancelReferral,
};
