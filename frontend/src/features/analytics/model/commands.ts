import { api } from "../../../shared/api";
import type { ApiOutput } from "../../../shared/api/mis";

export type AnalyticsCommands = {
  publish: () => Promise<ApiOutput<"MIS_RefreshAnalytics">>;
};

export const analyticsCommands: AnalyticsCommands = {
  publish: () => api.refreshAnalytics({}),
};
