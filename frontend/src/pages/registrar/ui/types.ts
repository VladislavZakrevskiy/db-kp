import type { MisApiTypes } from "../../../shared/api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type Patient = Schemas["v1Patient"];
export type Schedule = Schemas["v1Schedule"];
export type Appointment = Schemas["v1Appointment"] & {
  patientName?: string;
};
export type Staff = Schemas["v1Staff"];

export function appointmentPatientName(
  appointment?: Appointment,
): string | undefined {
  return appointment?.patientName || appointment?.patientFullName;
}
