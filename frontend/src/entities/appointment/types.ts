import type { MisApiTypes } from "../../shared/api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type Appointment = Schemas["v1Appointment"];

export type AppointmentPage = Schemas["v1ListAppointmentsResponse"];

export type AppointmentListQuery = NonNullable<
  MisApiTypes.operations["MIS_ListAppointments"]["parameters"]["query"]
>;

export type AppointmentFilter = Omit<AppointmentListQuery, "pageToken" | "pageSize">;
