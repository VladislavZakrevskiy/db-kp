import { createEvent } from "effector";

import type { MisApiTypes } from "../api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type ResultCreatedPayload = Schemas["v1Result"];
export type ReviewCreatedPayload = Schemas["v1Review"];

export const resultCreated = createEvent<ResultCreatedPayload>();

export const reviewCreated = createEvent<ReviewCreatedPayload>();
