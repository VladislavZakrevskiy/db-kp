import { beforeEach, expect, test } from "vitest";

import {
  clearDrafts,
  dropDraft,
  readDraft,
  rememberReturnTo,
  saveDraft,
  takeReturnTo,
} from "./drafts";

beforeEach(() => {
  clearDrafts();
  takeReturnTo();
});

test("черновик хранится в памяти и не теряется до явной очистки", () => {
  saveDraft("encounter/e1", { complaint: "Головная боль" });

  expect(readDraft("encounter/e1")).toEqual({ complaint: "Головная боль" });

  dropDraft("encounter/e1");
  expect(readDraft("encounter/e1")).toBeUndefined();
});

test("next возвращается один раз", () => {
  rememberReturnTo("/doctor?date=2026-12-20");

  expect(takeReturnTo()).toBe("/doctor?date=2026-12-20");
  expect(takeReturnTo()).toBeNull();
});

test("внешний адрес не попадает в next", () => {
  rememberReturnTo("//evil.example/login");
  expect(takeReturnTo()).toBeNull();

  rememberReturnTo("/registrar");
  rememberReturnTo("https://evil.example/");
  expect(takeReturnTo()).toBeNull();
});
