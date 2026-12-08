import { api } from "../../../shared/api";
import type { ApiBody, ApiOutput } from "../../../shared/api/mis";
import { withRequestId } from "../../../shared/lib";

export type StaffCommands = {
  create: (body: ApiBody<"MIS_CreateStaff">) => Promise<ApiOutput<"MIS_CreateStaff">>;
  update: (
    name: string,
    body: ApiBody<"MIS_UpdateStaff">,
  ) => Promise<ApiOutput<"MIS_UpdateStaff">>;
  disable: (
    name: string,
    body: ApiBody<"MIS_DisableStaff">,
  ) => Promise<ApiOutput<"MIS_DisableStaff">>;
};

export const staffCommands: StaffCommands = {
  create: (body) =>
    withRequestId("CreateStaff", body, (request) => api.createStaff(request)),
  update: (name, body) => api.updateStaff(name, body),
  disable: (name, body) => api.disable(name, body),
};
