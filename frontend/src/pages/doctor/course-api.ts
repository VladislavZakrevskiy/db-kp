import { ApiError, createTransport, resourceName } from "../../shared/api";
import type { ApiBody, ApiOutput } from "../../shared/api/mis";
import { getSessionToken, notifyUnauthorized, today, withRequestId } from "../../shared/lib";

const request = createTransport({ getToken: getSessionToken, onUnauthorized: notifyUnauthorized });

type Command =
  | "MIS_PrescribeCourse"
  | "MIS_RecordPerformance"
  | "MIS_CorrectPerformance"
  | "MIS_ReopenStep"
  | "MIS_StopCourse";

function send<K extends Command>(path: string, body: ApiBody<K> & object) {
  return withRequestId(path, body, (payload) =>
    request<ApiOutput<K>>(path, { method: "POST", body: payload }),
  );
}

export const courseApi = {
  async services(signal: AbortSignal) {
    const response = await request<ApiOutput<"MIS_ListServices">>(
      "services",
      {
        method: "GET",
        query: { date: today() },
      },
      signal,
    );
    return (response.items ?? []).flatMap(({ service }) =>
      service?.code && service.active !== false
        ? [{ value: service.code, label: service.displayName || service.code }]
        : [],
    );
  },
  async list(encounter: string, signal: AbortSignal) {
    const response = await request<ApiOutput<"MIS_ListCourses">>(
      "courses",
      { method: "GET", query: { encounter } },
      signal,
    );
    return response.items ?? [];
  },
  async performance(encounter: string, signal: AbortSignal) {
    try {
      const fact = await request<ApiOutput<"MIS_GetPerformance">>(
        `${resourceName(encounter)}/performance`,
        { method: "GET" },
        signal,
      );
      return fact.name ? fact : null;
    } catch (error) {
      if (error instanceof ApiError && error.code === 5) return null;
      throw error;
    }
  },
  prescribe: (body: ApiBody<"MIS_PrescribeCourse">) => send<"MIS_PrescribeCourse">("courses", body),
  record: (body: ApiBody<"MIS_RecordPerformance">) =>
    send<"MIS_RecordPerformance">("performances", body),
  correct: (name: string, body: ApiBody<"MIS_CorrectPerformance">) =>
    send<"MIS_CorrectPerformance">(`${resourceName(name)}:correct`, body),
  reopen: (name: string, body: ApiBody<"MIS_ReopenStep">) =>
    send<"MIS_ReopenStep">(`${resourceName(name)}:reopen`, body),
  stop: (name: string, body: ApiBody<"MIS_StopCourse">) =>
    send<"MIS_StopCourse">(`${resourceName(name)}:stop`, body),
};
