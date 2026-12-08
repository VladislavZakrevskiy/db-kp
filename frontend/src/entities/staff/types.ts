import type { MisApiTypes } from "../../shared/api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type Staff = Schemas["v1Staff"];

export type StaffPage = Schemas["v1ListStaffResponse"];

export type StaffListQuery = NonNullable<
  MisApiTypes.operations["MIS_ListStaff"]["parameters"]["query"]
>;

export type StaffQuery = Omit<StaffListQuery, "pageToken" | "pageSize">;
