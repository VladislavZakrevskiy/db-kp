import { api } from "../../../shared/api";
import type { ApiBody } from "../../../shared/api/mis";
import { withRequestId } from "../../../shared/lib";

export const bookingCommands = {
  create: (body: ApiBody<"MIS_CreateAppointment">) =>
    withRequestId("CreateAppointment", body, (request) =>
      api.createAppointment(request),
    ),
};
