import { createTransport, resourceName } from "../../shared/api";
import type { ApiBody, ApiOutput } from "../../shared/api/mis";
import { getSessionToken, notifyUnauthorized } from "../../shared/lib";

const request = createTransport({ getToken: getSessionToken, onUnauthorized: notifyUnauthorized });

export const portalApi = {
  assign(name: string, body: ApiBody<"MIS_AssignAppointmentPatient">) {
    return request<ApiOutput<"MIS_AssignAppointmentPatient">>(
      `${resourceName(name)}:assignPatient`,
      {
        method: "POST",
        body,
      },
    );
  },
  link(name: string, signal: AbortSignal) {
    return request<ApiOutput<"MIS_GetChartLink">>(
      `${resourceName(name)}/portalLink`,
      { method: "GET" },
      signal,
    );
  },
  issue(name: string, body: ApiBody<"MIS_IssuePortalCode">) {
    return request<ApiOutput<"MIS_IssuePortalCode">>(`${resourceName(name)}:issuePortalCode`, {
      method: "POST",
      body,
    });
  },
  revoke(name: string, body: ApiBody<"MIS_RevokeChartLink">) {
    return request<ApiOutput<"MIS_RevokeChartLink">>(`${resourceName(name)}:revokeLink`, {
      method: "POST",
      body,
    });
  },
};
