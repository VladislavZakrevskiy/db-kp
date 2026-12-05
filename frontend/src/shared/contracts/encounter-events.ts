import { createEvent } from "effector";

import type { MisApiTypes } from "../api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type EncounterChangedPayload = Schemas["v1Encounter"];
export type RecordSavedPayload = Schemas["v1Record"];

export const encounterChanged = createEvent<EncounterChangedPayload>();

export const recordSaved = createEvent<RecordSavedPayload>();
