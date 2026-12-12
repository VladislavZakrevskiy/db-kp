import { createEvent } from "effector";

import { createTransport, type Model } from "../../shared/api";

export type PortalProfile = Model<"PortalProfile">;
export type MyAppointment = Model<"MyAppointment">;
export const unauthorized = createEvent<string>();

function transport(token: string) {
  return createTransport({
    getToken: () => token,
    onUnauthorized: () => unauthorized(token),
  });
}

export function portal<T>(token: string, path: string, body?: unknown): Promise<T> {
  return transport(token)<T>(path.replace(/^\/v1\//, ""), {
    method: body === undefined ? "GET" : "POST",
    body,
  });
}

export function updateProfile(token: string, body: Model<"UpdateMyProfileRequest">) {
  return transport(token)<PortalProfile>("me", { method: "PATCH", body });
}
