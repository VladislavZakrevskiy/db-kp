import { createEvent } from "effector";

import type { MisApiTypes } from "../api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type AppointmentChangedPayload = Schemas["v1Appointment"];

export const appointmentChanged = createEvent<AppointmentChangedPayload>();
