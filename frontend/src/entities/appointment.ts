import type { Model } from "../shared/api";

export type Appointment = Model<"Appointment">;

export const isBooked = (status?: string | null) => status === "BOOKED";
export const isInProgress = (status?: string | null) => status === "IN_PROGRESS";
export const isCancelled = (status?: string | null) => status === "CANCELLED";

export function appointmentStatusTheme(status?: string | null) {
  if (status === "COMPLETED") {return "success";}
  if (isCancelled(status)) {return "danger";}
  if (isInProgress(status)) {return "info";}
  return "normal";
}
