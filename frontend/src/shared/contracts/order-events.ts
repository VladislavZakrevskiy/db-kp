import { createEvent } from "effector";

import type { MisApiTypes } from "../api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type OrderChangedPayload = Schemas["v1Prescription"] | Schemas["v1Referral"];

export const orderChanged = createEvent<OrderChangedPayload>();
