import { api } from "../../../shared/api";
import type { ApiBody } from "../../../shared/api/mis";
import { withRequestId } from "../../../shared/lib";

export const resultsCommands = {
  createResult: (body: ApiBody<"MIS_CreateResult">) =>
    withRequestId("CreateResult", body, (request) => api.createResult(request)),
  createReview: (body: ApiBody<"MIS_CreateReview">) =>
    withRequestId("CreateReview", body, (request) => api.createReview(request)),
};
