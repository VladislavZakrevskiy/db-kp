import { useRef } from "react";

import { createTransport, resourceName } from "../../../shared/api";
import type { ApiBody, ApiOutput } from "../../../shared/api/mis";
import { getSessionToken, notifyUnauthorized } from "../../../shared/lib";

const request = createTransport({ getToken: getSessionToken, onUnauthorized: notifyUnauthorized });

// Номер подтверждения остаётся только в открытом диалоге, не в общем кэше команд.
export function useFamilyRequestId() {
  const retry = useRef<{ key: string; id: string }>();
  return (body: object) => {
    const key = JSON.stringify(body);
    if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
    return retry.current.id;
  };
}

export const familyApi = {
  create(body: ApiBody<"MIS_CreateMinorPatient">) {
    return request<ApiOutput<"MIS_CreateMinorPatient">>("minors", { method: "POST", body });
  },
  update(name: string, body: ApiBody<"MIS_UpdateMinorPatient">) {
    return request<ApiOutput<"MIS_UpdateMinorPatient">>(`minors/${resourceName(name)}`, {
      method: "PATCH",
      body,
    });
  },
  list(patient: string, signal: AbortSignal) {
    return request<ApiOutput<"MIS_ListRepresentations">>(
      "representations",
      { method: "GET", query: { patient } },
      signal,
    );
  },
  grant(body: ApiBody<"MIS_GrantRepresentation">) {
    return request<ApiOutput<"MIS_GrantRepresentation">>("representations", {
      method: "POST",
      body,
    });
  },
  change(name: string, body: ApiBody<"MIS_ChangeRepresentation">) {
    return request<ApiOutput<"MIS_ChangeRepresentation">>(`${resourceName(name)}:change`, {
      method: "POST",
      body,
    });
  },
};
