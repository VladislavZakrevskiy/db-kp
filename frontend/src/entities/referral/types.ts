export type Referral = {
  name: string;
  encounter: string | null;
  responsibleDoctor: string | null;
  author: string | null;
  createdAt: string | null;
  study: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  etag: string | null;
};

export type ReferralPage = {
  items: Referral[];
  nextPageToken: string | null;
};
