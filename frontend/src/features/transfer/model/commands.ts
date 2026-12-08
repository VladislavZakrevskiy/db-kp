import { api } from "../../../shared/api";
import type { ApiBody, ApiOutput } from "../../../shared/api/mis";

export type TransferCommands = {
  encounter: (
    name: string,
    body: ApiBody<"MIS_TransferEncounter">,
  ) => Promise<ApiOutput<"MIS_TransferEncounter">>;
  referral: (
    name: string,
    body: ApiBody<"MIS_TransferReferral">,
  ) => Promise<ApiOutput<"MIS_TransferReferral">>;
};

export const transferCommands: TransferCommands = {
  encounter: (name, body) => api.transferEncounter(name, body),
  referral: (name, body) => api.transferReferral(name, body),
};
