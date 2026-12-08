import { api } from "../../../shared/api";
import type { ApiBody, ApiOutput } from "../../../shared/api/mis";
import { withRequestId } from "../../../shared/lib";

export type ResultsCommands = {
  createResult: (
    body: ApiBody<"MIS_CreateResult">,
  ) => Promise<ApiOutput<"MIS_CreateResult">>;
  createReview: (
    body: ApiBody<"MIS_CreateReview">,
  ) => Promise<ApiOutput<"MIS_CreateReview">>;
};

export const resultsCommands: ResultsCommands = {
  createResult: (body) =>
    withRequestId("CreateResult", body, (request) => api.createResult(request)),
  createReview: (body) =>
    withRequestId("CreateReview", body, (request) => api.createReview(request)),
};
