import { beforeEach, describe, expect, test, vi } from "vitest";

import { bookingCommands } from "./commands";

const api = vi.hoisted(() => ({ createAppointment: vi.fn() }));

vi.mock("../../../shared/api", () => ({ api }));

beforeEach(() => {
  api.createAppointment.mockReset();
});

describe("bookingCommands.create", () => {
  test("повтор после неизвестного исхода шлёт тот же requestId", async () => {
    api.createAppointment
      .mockRejectedValueOnce(new Error("таймаут"))
      .mockResolvedValueOnce({ name: "appointments/a1" });

    const body = { resource: { startsAt: "2026-12-20T09:00:00Z" } };

    await expect(bookingCommands.create(body)).rejects.toThrow("таймаут");
    await bookingCommands.create(body);

    const first = api.createAppointment.mock.calls[0]?.[0] as {
      requestId?: string;
    };
    const second = api.createAppointment.mock.calls[1]?.[0] as {
      requestId?: string;
    };

    expect(first.requestId).toBeTruthy();
    expect(second.requestId).toBe(first.requestId);
  });

  test("после успеха новое создание получает новый ключ", async () => {
    api.createAppointment.mockResolvedValue({ name: "appointments/a2" });
    const body = { resource: { startsAt: "2026-12-21T09:00:00Z" } };

    await bookingCommands.create(body);
    await bookingCommands.create(body);

    const first = api.createAppointment.mock.calls[0]?.[0] as {
      requestId?: string;
    };
    const second = api.createAppointment.mock.calls[1]?.[0] as {
      requestId?: string;
    };

    expect(second.requestId).not.toBe(first.requestId);
  });

  test("ключ вызывающего кода не подменяется", async () => {
    api.createAppointment.mockResolvedValue({ name: "appointments/a3" });

    await bookingCommands.create({ resource: {}, requestId: "fixed-key" });

    expect(api.createAppointment).toHaveBeenCalledWith({
      resource: {},
      requestId: "fixed-key",
    });
  });
});
