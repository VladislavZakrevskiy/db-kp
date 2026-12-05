import { createEvent } from "effector";

import type { MisApiTypes } from "../api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type AnalyticsRefreshedPayload = Schemas["v1AnalyticsStatus"];

export const analyticsRefreshed = createEvent<AnalyticsRefreshedPayload>();
