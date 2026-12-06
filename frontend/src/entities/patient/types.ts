import type { MisApiTypes } from "../../shared/api/mis";

type Schemas = MisApiTypes.components["schemas"];

export type Patient = Schemas["v1Patient"];

export type PatientPage = Schemas["v1ListPatientsResponse"];

export type PatientListQuery = NonNullable<
  MisApiTypes.operations["MIS_ListPatients"]["parameters"]["query"]
>;

export type PatientQuery = Omit<PatientListQuery, "pageToken" | "pageSize">;
