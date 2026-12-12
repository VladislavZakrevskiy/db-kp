import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { render } from "../../../test/doctor-gravity";
import type { Model } from "../../../shared/api";
import { courseApi } from "../course-api";
import { Courses } from "./courses";

const encounter = "encounters/42";
const service = { code: "MAS", displayName: "Массаж", ordinal: 3 };
const future = "2099-12-01T10:00:00Z";
const course: Model<"Course"> = {
  name: "courses/1",
  etag: "4",
  status: "ACTIVE",
  displayName: "Массаж",
  steps: ["COMPLETED", "COMPLETED", "BOOKED", "AVAILABLE", "AVAILABLE"].map((status, i) => ({
    name: `steps/${i + 1}`,
    ordinal: i + 1,
    etag: "2",
    status,
    startsAt: status === "BOOKED" ? future : undefined,
    performedAt: status === "COMPLETED" ? "2025-01-01T10:00:00Z" : undefined,
  })),
};

const input = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = (name: string) => within(screen.getByRole("dialog")).getByRole("button", { name });

it("назначает только из активного визита: обязательные окна МСК → RFC3339, интервалы в минутах", async () => {
  vi.spyOn(courseApi, "services").mockResolvedValue([{ value: "MAS", label: "Массаж" }]);
  vi.spyOn(courseApi, "list").mockResolvedValue([]);
  const prescribe = vi.spyOn(courseApi, "prescribe").mockResolvedValue(course);
  render(<Courses encounter={encounter} appointment={{}} closed={false} />);
  fireEvent.click(screen.getByText("Назначить курс"));
  fireEvent.click(await screen.findByRole("combobox", { name: "Услуга курса" }));
  fireEvent.click(await screen.findByRole("option", { name: "Массаж" }));
  input("Шаг 1: с", "2099-12-01T13:00");
  input("Шаг 1: до", "2099-12-01T14:00");
  fireEvent.click(screen.getByText("Добавить шаг"));
  expect(screen.getByLabelText("Шаг 2: с")).toHaveFocus();
  input("Шаг 2: с", "2099-12-02T13:00");
  input("Шаг 2: до", "2099-12-02T14:00");
  input("Минимум (мин)", "1420");
  input("Максимум (мин)", "10");
  expect(submit("Назначить курс")).toBeDisabled();
  input("Максимум (мин)", "1500");
  input("Подготовка к процедурам", "Полотенце");
  fireEvent.click(submit("Назначить курс"));
  await screen.findByText(/Курс назначен/);
  expect(prescribe).toHaveBeenCalledWith({
    encounter,
    code: "MAS",
    minIntervalMinutes: 1420,
    maxIntervalMinutes: 1500,
    preparation: "Полотенце",
    windows: [
      { startsAt: "2099-12-01T10:00:00.000Z", endsAt: "2099-12-01T11:00:00.000Z" },
      { startsAt: "2099-12-02T10:00:00.000Z", endsAt: "2099-12-02T11:00:00.000Z" },
    ],
  });
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Услуга и курсы" })).toHaveFocus(),
  );
});

it("записывает только явный факт текущего визита и исправляет версию с причиной", async () => {
  const fact = {
    name: "performances/7",
    etag: "3",
    performedAt: "2025-02-02T11:00:00Z",
    performer: "staff/1",
  };
  vi.spyOn(courseApi, "list").mockResolvedValue([]);
  const read = vi
    .spyOn(courseApi, "performance")
    .mockResolvedValueOnce(null)
    .mockResolvedValue(fact);
  const record = vi.spyOn(courseApi, "record").mockResolvedValue(fact);
  const correct = vi.spyOn(courseApi, "correct").mockResolvedValue({ ...fact, etag: "4" });
  const view = render(<Courses encounter={encounter} appointment={{ service }} closed={false} />);
  fireEvent.click(await screen.findByText("Подтвердить выполнение"));
  expect(record).not.toHaveBeenCalled();
  input("Фактическое время (МСК)", "2025-02-02T14:00");
  fireEvent.click(submit("Записать выполнение"));
  await screen.findByText(/исполнитель: staff\/1/);
  expect(read).toHaveBeenCalledWith(encounter, expect.any(AbortSignal));
  expect(record).toHaveBeenCalledWith({ encounter, performedAt: "2025-02-02T11:00:00.000Z" });
  view.rerender(<Courses encounter={encounter} appointment={{ service }} closed />);
  expect(screen.queryByText("Назначить курс")).toBeNull();
  fireEvent.click(screen.getByText("Исправить время выполнения"));
  input("Фактическое время (МСК)", "2025-02-02T14:15");
  expect(submit("Сохранить исправление")).toBeDisabled();
  input("Причина исправления", "Ошибка времени");
  fireEvent.click(submit("Сохранить исправление"));
  await screen.findByText("Исправление сохранено.");
  expect(correct).toHaveBeenCalledWith("performances/7", {
    etag: "3",
    performedAt: "2025-02-02T11:15:00.000Z",
    correctionReason: "Ошибка времени",
  });
});

it.each([false, true])(
  "показывает отменяемые записи, отказывает при начатой процедуре: %s",
  async (started) => {
    const updated = {
      ...course,
      steps: course.steps?.map((step) =>
        step.status === "BOOKED" ? { ...step, status: "IN_PROGRESS" } : step,
      ),
    };
    const stopped = {
      ...course,
      status: "STOPPED",
      steps: course.steps?.map((step) =>
        step.status === "COMPLETED" ? step : { ...step, status: "CANCELLED" },
      ),
    };
    vi.spyOn(courseApi, "list")
      .mockResolvedValueOnce([course])
      .mockResolvedValueOnce([started ? updated : course])
      .mockResolvedValue([started ? updated : stopped]);
    const stop = vi.spyOn(courseApi, "stop").mockResolvedValue(stopped);
    render(<Courses encounter={encounter} appointment={{}} closed />);
    expect(
      await screen.findByText("Выполнено 2 из 5 · запланировано 1 · нужно выбрать время: 2"),
    ).toBeVisible();
    fireEvent.click(screen.getByText("Остановить курс"));
    expect(within(screen.getByRole("dialog")).getByRole("listitem")).toHaveTextContent(
      "Шаг 3 · 2099-12-01 13:00",
    );
    expect(submit("Остановить курс")).toBeDisabled();
    input("Причина решения", "Отмена по показаниям");
    fireEvent.click(submit("Остановить курс"));
    if (started) {
      await screen.findByText(/Процедура начата/);
      expect(stop).not.toHaveBeenCalled();
    } else {
      await screen.findByText("Курс прекращён");
      expect(stop).toHaveBeenCalledWith("courses/1", { etag: "4", reason: "Отмена по показаниям" });
      expect(screen.getAllByText(/Выполнение: 2025/)).toHaveLength(2);
    }
    expect(screen.queryByText("Остановить курс")).toBeNull();
  },
);

it("закрытие без факта не увеличивает прогресс; повтор использует версию шага", async () => {
  vi.spyOn(courseApi, "performance").mockResolvedValue(null);
  vi.spyOn(courseApi, "list").mockResolvedValue([
    { ...course, steps: [{ name: "steps/8", ordinal: 1, etag: "9", status: "NEEDS_REVIEW" }] },
  ]);
  const reopen = vi.spyOn(courseApi, "reopen").mockResolvedValue(course);
  render(<Courses encounter={encounter} appointment={{ service }} closed />);
  await screen.findByText(/Выполнено 0 из 1/);
  expect(screen.queryByText("Подтвердить выполнение")).toBeNull();
  fireEvent.click(screen.getByText("Разрешить повтор шага 1"));
  expect(submit("Разрешить повтор")).toBeDisabled();
  input("Причина решения", "Не проведено");
  fireEvent.click(submit("Разрешить повтор"));
  await screen.findByText(/Повтор разрешён/);
  expect(reopen).toHaveBeenCalledWith("steps/8", { etag: "9", reason: "Не проведено" });
});

it("после потери ответа повторяет тот же requestId, а не создаёт второе выполнение", async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(new Response(JSON.stringify({ name: "performances/1" })));
  vi.stubGlobal("fetch", fetcher);
  const body = { encounter, performedAt: "2025-02-02T11:00:00Z" };
  await expect(courseApi.record(body)).rejects.toMatchObject({ kind: "network" });
  await courseApi.record(body);
  const [first, retry] = fetcher.mock.calls.map(([url, init]) => ({
    url,
    ...JSON.parse(String(init?.body)),
  }));
  expect(first).toMatchObject({
    url: "/v1/performances",
    ...body,
    requestId: expect.stringMatching(/^[\da-f-]{36}$/),
  });
  expect(retry).toEqual(first);
});
