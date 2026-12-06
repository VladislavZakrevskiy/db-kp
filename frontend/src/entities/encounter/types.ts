export type Encounter = {
  name: string;
  appointment: string | null;
  responsibleDoctor: string | null;
  patient: string | null;
  openedAt: string | null;
  closedAt: string | null;
  etag: string | null;
};

export type ClinicalRecord = {
  name: string;
  encounter: string | null;
  version: number | null;
  author: string | null;
  createdAt: string | null;
  complaints: string | null;
  history: string | null;
  examination: string | null;
  diagnosis: string | null;
  recommendations: string | null;
  correctionReason: string | null;
};

export type EncounterRecordPage = {
  items: ClinicalRecord[];
  nextPageToken: string | null;
};
