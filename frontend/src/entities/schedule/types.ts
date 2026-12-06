import type { MisApiTypes } from "../../shared/api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type Schedule = Schemas["v1Schedule"];

export type SchedulePage = Schemas["v1ListSchedulesResponse"];

export type ScheduleListQuery = NonNullable<
  MisApiTypes.operations["MIS_ListSchedules"]["parameters"]["query"]
>;

export type ScheduleFilter = Omit<ScheduleListQuery, "pageToken" | "pageSize">;
