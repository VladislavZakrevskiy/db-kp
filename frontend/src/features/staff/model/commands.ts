import { api } from "../../../shared/api";
import type { ApiBody } from "../../../shared/api/mis";
import { withRequestId } from "../../../shared/lib";

export const staffCommands = {
  create: (body: ApiBody<"MIS_CreateStaff">) =>
    withRequestId("CreateStaff", body, (request) => api.createStaff(request)),
};
