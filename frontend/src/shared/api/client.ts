import { getSessionToken, notifyUnauthorized } from "../lib/session-storage";
import { createApi } from "./endpoints";
import { createTransport } from "./transport";

export const request = createTransport({
  getToken: getSessionToken,
  onUnauthorized: notifyUnauthorized,
});

export const api = createApi(request);
