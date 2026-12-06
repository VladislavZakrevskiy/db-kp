export type { AppointmentApi } from "./api/appointment-api";
export { appointmentApi } from "./api/appointment-api";
export type { AppointmentModel, AppointmentModelDeps } from "./model";
export { createAppointmentModel } from "./model";
export type {
  Appointment,
  AppointmentFilter,
  AppointmentListQuery,
  AppointmentPage,
} from "./types";
export { AppointmentFacts } from "./ui/appointment-facts";
export type { AppointmentStatusTheme } from "./ui/appointment-status";
export {
  appointmentStatusLabel,
  appointmentStatusTheme,
  BOOKED,
  CANCELLED,
  COMPLETED,
  IN_PROGRESS,
  isBooked,
  isCancelled,
  isCompleted,
  isInProgress,
} from "./ui/appointment-status";
