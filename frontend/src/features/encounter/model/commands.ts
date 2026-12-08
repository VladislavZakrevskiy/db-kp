import { api } from "../../../shared/api";
import type { ApiBody, ApiOutput } from "../../../shared/api/mis";
import { withRequestId } from "../../../shared/lib";

export type EncounterCommands = {
  start: (
    name: string,
    body: ApiBody<"MIS_StartAppointment">,
  ) => Promise<ApiOutput<"MIS_StartAppointment">>;
  saveRecord: (
    body: ApiBody<"MIS_CreateRecord">,
  ) => Promise<ApiOutput<"MIS_CreateRecord">>;
  complete: (
    name: string,
    body: ApiBody<"MIS_CompleteEncounter">,
  ) => Promise<ApiOutput<"MIS_CompleteEncounter">>;
  createPrescription: (
    body: ApiBody<"MIS_CreatePrescription">,
  ) => Promise<ApiOutput<"MIS_CreatePrescription">>;
  cancelPrescription: (
    name: string,
    body: ApiBody<"MIS_CancelPrescription">,
  ) => Promise<ApiOutput<"MIS_CancelPrescription">>;
  createReferral: (
    body: ApiBody<"MIS_CreateReferral">,
  ) => Promise<ApiOutput<"MIS_CreateReferral">>;
  cancelReferral: (
    name: string,
    body: ApiBody<"MIS_CancelReferral">,
  ) => Promise<ApiOutput<"MIS_CancelReferral">>;
};

export const encounterCommands: EncounterCommands = {
  start: (name, body) => api.start(name, body),
  saveRecord: (body) =>
    withRequestId("CreateRecord", body, (request) => api.createRecord(request)),
  complete: (name, body) => api.complete(name, body),
  createPrescription: (body) =>
    withRequestId("CreatePrescription", body, (request) =>
      api.createPrescription(request),
    ),
  cancelPrescription: (name, body) => api.cancelPrescription(name, body),
  createReferral: (body) =>
    withRequestId("CreateReferral", body, (request) =>
      api.createReferral(request),
    ),
  cancelReferral: (name, body) => api.cancelReferral(name, body),
};
