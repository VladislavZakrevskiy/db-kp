import { createEvent } from "effector";

import type { MisApiTypes } from "../api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type StaffChangedPayload = Schemas["v1Staff"];

export const staffChanged = createEvent<StaffChangedPayload>();
