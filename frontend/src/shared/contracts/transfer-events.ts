import { createEvent } from "effector";

import type { MisApiTypes } from "../api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type TransferChangedPayload = Schemas["v1TransferItem"];

export const transferChanged = createEvent<TransferChangedPayload>();
