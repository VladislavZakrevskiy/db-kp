export type Prescription = {
  name: string;
  encounter: string | null;
  author: string | null;
  createdAt: string | null;
  text: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  etag: string | null;
};

export type PrescriptionPage = {
  items: Prescription[];
  nextPageToken: string | null;
};
