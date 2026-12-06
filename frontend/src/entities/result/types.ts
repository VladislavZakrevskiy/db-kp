export type ClinicalResult = {
  name: string;
  referral: string | null;
  version: number | null;
  author: string | null;
  enteredAt: string | null;
  performedAt: string | null;
  source: string | null;
  resultText: string | null;
  correctionReason: string | null;
};

export type ResultVersion = {
  version: number;
  result: ClinicalResult;
};

export type ResultPage = {
  items: ClinicalResult[];
  nextPageToken: string | null;
};

export type Review = {
  name: string;
  result: string | null;
  version: number | null;
  doctor: string | null;
  reviewedAt: string | null;
  conclusion: string | null;
  correctionReason: string | null;
};

export type ReviewPage = {
  items: Review[];
  nextPageToken: string | null;
};
