import { renderHook, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { api } from "../../../shared/api";
import { useSchedule } from "./use-schedule";

test("регистратор видит врачей и смены со всех страниц", async () => {
  const staff = vi.spyOn(api, "staff")
    .mockResolvedValueOnce({ items: [{ name: "staff/1" }], nextPageToken: "more" })
    .mockResolvedValueOnce({ items: [{ name: "staff/2" }] });
  vi.spyOn(api, "schedules")
    .mockResolvedValueOnce({ items: [{ doctor: "staff/1" }], nextPageToken: "next" })
    .mockResolvedValueOnce({ items: [{ doctor: "staff/2" }] });
  vi.spyOn(api, "appointments").mockResolvedValue({ items: [] });

  const { result } = renderHook(() => useSchedule({ doctor: "", date: "2026-12-01" }, 0));
  await waitFor(() => expect(result.current.scheduleLoading).toBe(false));
  expect(staff).toHaveBeenLastCalledWith(
    expect.objectContaining({ role: "doctor", pageToken: "more" }), expect.any(AbortSignal),
  );
  expect(result.current.doctors.map((d) => d.name)).toEqual(["staff/1", "staff/2"]);
  expect(result.current.schedules.map((s) => s.doctor)).toEqual(["staff/1", "staff/2"]);
});
