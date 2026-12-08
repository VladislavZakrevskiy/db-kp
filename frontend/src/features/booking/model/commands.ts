import { api } from "../../../shared/api";
import type { ApiBody, ApiOutput } from "../../../shared/api/mis";
import { withRequestId } from "../../../shared/lib";

export type BookingCommands = {
  create: (
    body: ApiBody<"MIS_CreateAppointment">,
  ) => Promise<ApiOutput<"MIS_CreateAppointment">>;
  reschedule: (
    name: string,
    body: ApiBody<"MIS_RescheduleAppointment">,
  ) => Promise<ApiOutput<"MIS_RescheduleAppointment">>;
  cancel: (
    name: string,
    body: ApiBody<"MIS_CancelAppointment">,
  ) => Promise<ApiOutput<"MIS_CancelAppointment">>;
};

export const bookingCommands: BookingCommands = {
  create: (body) =>
    withRequestId("CreateAppointment", body, (request) =>
      api.createAppointment(request),
    ),
  reschedule: (name, body) => api.reschedule(name, body),
  cancel: (name, body) => api.cancelAppointment(name, body),
};
