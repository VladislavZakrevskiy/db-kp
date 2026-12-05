import {
  getSessionToken,
  notifyUnauthorized,
} from "../lib";
import { createApi } from "./endpoints";
import { createTransport } from "./transport";

export { ApiError } from "./errors";
export type { Model } from "./mis";
export {
  $session,
  $sessionExpired,
  sessionExpired,
  sessionExpiredDismissed,
  signedIn,
  signedOut,
} from "../lib";

const transport = createTransport({
  getToken: getSessionToken,
  onUnauthorized: notifyUnauthorized,
});

export const api = createApi(transport);
