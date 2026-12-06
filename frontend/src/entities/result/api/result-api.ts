import type {MisApiTypes} from "../../../shared/api/mis";
import type {ClinicalResult, ResultPage, Review, ReviewPage} from "../types";

type Operation = keyof MisApiTypes.operations;
type Query<K extends Operation> = NonNullable<
  MisApiTypes.operations[K]["parameters"]["query"]
>;
type Output<K extends Operation> =
  MisApiTypes.operations[K]["responses"][200]["content"]["application/json"];

export type ResultPageParams = {
  referral: string;
  pageToken: string | null;
};

export type ReviewPageParams = {
  result: string;
  pageToken: string | null;
};

export type ResultEndpoints = {
  results: (
    query: Query<"MIS_ListResults">,
    signal?: AbortSignal,
  ) => Promise<Output<"MIS_ListResults">>;
  reviews: (
    query: Query<"MIS_ListReviews">,
    signal?: AbortSignal,
  ) => Promise<Output<"MIS_ListReviews">>;
};

export type ResultApi = {
  versions: (params: ResultPageParams, signal: AbortSignal) => Promise<ResultPage>;
  reviews: (params: ReviewPageParams, signal: AbortSignal) => Promise<ReviewPage>;
};

export function toResult(
  dto: MisApiTypes.components["schemas"]["v1Result"],
): ClinicalResult {
  if (!dto.name) {
    throw new Error("Ответ API не содержит имени ресурса «результат».");
  }

  return {
    name: dto.name,
    referral: dto.referral ?? null,
    version: dto.version ?? null,
    author: dto.author ?? null,
    enteredAt: dto.enteredAt ?? null,
    performedAt: dto.performedAt ?? null,
    source: dto.source ?? null,
    resultText: dto.resultText ?? null,
    correctionReason: dto.correctionReason ?? null,
  };
}

export function toReview(dto: MisApiTypes.components["schemas"]["v1Review"]): Review {
  if (!dto.name) {
    throw new Error("Ответ API не содержит имени ресурса «заключение».");
  }

  return {
    name: dto.name,
    result: dto.result ?? null,
    version: dto.version ?? null,
    doctor: dto.doctor ?? null,
    reviewedAt: dto.reviewedAt ?? null,
    conclusion: dto.conclusion ?? null,
    correctionReason: dto.correctionReason ?? null,
  };
}

export function toResultPage(
  dto: MisApiTypes.components["schemas"]["v1ListResultsResponse"],
): ResultPage {
  return {
    items: (dto.items ?? []).map(toResult),
    nextPageToken: dto.nextPageToken ?? null,
  };
}

export function toReviewPage(
  dto: MisApiTypes.components["schemas"]["v1ListReviewsResponse"],
): ReviewPage {
  return {
    items: (dto.items ?? []).map(toReview),
    nextPageToken: dto.nextPageToken ?? null,
  };
}

export function createResultApi(endpoints: ResultEndpoints): ResultApi {
  return {
    versions: async (params, signal) =>
      toResultPage(
        await endpoints.results(
          {referral: params.referral, pageToken: params.pageToken ?? undefined},
          signal,
        ),
      ),
    reviews: async (params, signal) =>
      toReviewPage(
        await endpoints.reviews(
          {result: params.result, pageToken: params.pageToken ?? undefined},
          signal,
        ),
      ),
  };
}
