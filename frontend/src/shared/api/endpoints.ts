import type { Transport } from "./transport";
import type { ApiBody, ApiOperation, ApiOutput, ApiQuery } from "./mis";

export function resourceName(name: string): string {
  if (!/^[a-zA-Z]+\/[\w.~-]+$/.test(name)) {
    throw new Error("Некорректное имя объекта.");
  }

  return name.split("/").map(encodeURIComponent).join("/");
}

export function createApi(request: Transport) {
  function list<K extends ApiOperation>(path: string) {
    return (query: ApiQuery<K>, signal?: AbortSignal) =>
      request<ApiOutput<K>>(path, { method: "GET", query }, signal);
  }

  function get<K extends ApiOperation>(suffix = "") {
    return (name: string, signal?: AbortSignal) =>
      request<ApiOutput<K>>(resourceName(name) + suffix, { method: "GET" }, signal);
  }

  function post<K extends ApiOperation>(path: string) {
    return (body: ApiBody<K>, signal?: AbortSignal) =>
      request<ApiOutput<K>>(path, { method: "POST", body }, signal);
  }

  function command<K extends ApiOperation>(suffix: string, method: "POST" | "PATCH" = "POST") {
    return (name: string, body: ApiBody<K>, signal?: AbortSignal) =>
      request<ApiOutput<K>>(resourceName(name) + suffix, { method, body }, signal);
  }

  return {
    login: post<"MIS_Login">("sessions:login"),
    publicAvailability: (date: string, signal?: AbortSignal) =>
      request<ApiOutput<"MIS_GetPublicAvailability">>(
        "public/availability",
        { method: "GET", anonymous: true, query: { date } },
        signal,
      ),
    patients: list<"MIS_ListPatients">("patients"),
    createPatient: post<"MIS_CreatePatient">("patients"),
    updatePatient: command<"MIS_UpdatePatient">("", "PATCH"),
    staff: list<"MIS_ListStaff">("staff"),
    createStaff: post<"MIS_CreateStaff">("staff"),
    updateStaff: command<"MIS_UpdateStaff">("", "PATCH"),
    disable: command<"MIS_DisableStaff">(":disable"),
    schedules: list<"MIS_ListSchedules">("schedules"),
    createSchedule: post<"MIS_CreateSchedule">("schedules"),
    updateSchedule: command<"MIS_UpdateSchedule">("", "PATCH"),
    deleteSchedule: (
      name: string,
      query: ApiQuery<"MIS_DeleteSchedule">,
      signal?: AbortSignal,
    ) =>
      request<ApiOutput<"MIS_DeleteSchedule">>(
        resourceName(name),
        { method: "DELETE", query },
        signal,
      ),
    appointments: list<"MIS_ListAppointments">("appointments"),
    createAppointment: post<"MIS_CreateAppointment">("appointments"),
    reschedule: command<"MIS_RescheduleAppointment">(":reschedule"),
    cancelAppointment: command<"MIS_CancelAppointment">(":cancel"),
    start: command<"MIS_StartAppointment">(":start"),
    encounters: list<"MIS_ListEncounters">("encounters"),
    encounter: get<"MIS_GetEncounter">(),
    complete: command<"MIS_CompleteEncounter">(":complete"),
    chart: get<"MIS_GetChart">("/chart"),
    records: list<"MIS_ListRecords">("records"),
    createRecord: post<"MIS_CreateRecord">("records"),
    prescriptions: list<"MIS_ListPrescriptions">("prescriptions"),
    createPrescription: post<"MIS_CreatePrescription">("prescriptions"),
    cancelPrescription: command<"MIS_CancelPrescription">(":cancel"),
    referrals: list<"MIS_ListReferrals">("referrals"),
    referral: get<"MIS_GetReferral">(),
    createReferral: post<"MIS_CreateReferral">("referrals"),
    cancelReferral: command<"MIS_CancelReferral">(":cancel"),
    results: list<"MIS_ListResults">("results"),
    resultQueue: list<"MIS_ListResultQueue">("resultQueue"),
    createResult: post<"MIS_CreateResult">("results"),
    reviews: list<"MIS_ListReviews">("reviews"),
    createReview: post<"MIS_CreateReview">("reviews"),
    transferItems: list<"MIS_ListTransferItems">("transferItems"),
    transferEncounter: command<"MIS_TransferEncounter">(":transfer"),
    transferReferral: command<"MIS_TransferReferral">(":transfer"),
    audit: list<"MIS_ListAuditEntries">("auditEntries"),
    workload: list<"MIS_ListMonthlyWorkloads">("monthlyWorkloads"),
    analyticsStatus: (signal?: AbortSignal) =>
      request<ApiOutput<"MIS_GetAnalyticsStatus">>(
        "analytics/status",
        { method: "GET" },
        signal,
      ),
    refreshAnalytics: post<"MIS_RefreshAnalytics">("analytics:refresh"),
  };
}
