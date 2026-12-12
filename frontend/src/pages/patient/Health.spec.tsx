import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ComponentProps, createContext, type ReactNode, useContext } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { Model } from "../../shared/api";
import { type MyAppointment, portal } from "./api";
import { useRecipient } from "./family";
import { Health, NextStep } from "./Health";
import { Visits } from "./Visits";

const Tabs = createContext<(value: string) => void>(() => {});

vi.mock("@gravity-ui/uikit", () => {
  return {
    Button: ({ children, onClick, disabled, "aria-label": label }: ComponentProps<"button">) => (
      <button aria-label={label} disabled={disabled} onClick={onClick}>
        {children}
      </button>
    ),
    TabProvider: ({
      children,
      onUpdate,
    }: {
      children: ReactNode;
      onUpdate: (value: string) => void;
    }) => <Tabs.Provider value={onUpdate}>{children}</Tabs.Provider>,
    TabList: ({ children }: { children: ReactNode }) => <div role="tablist">{children}</div>,
    Tab: function Tab({ children, value }: { children: ReactNode; value: string }) {
      const select = useContext(Tabs);
      return (
        <button role="tab" onClick={() => select(value)}>
          {children}
        </button>
      );
    },
    Label: ({ children }: { children: ReactNode }) => <span>{children}</span>,
    Skeleton: () => null,
  };
});

vi.mock("./family", () => ({ useRecipient: vi.fn() }));
vi.mock("./api", () => ({ portal: vi.fn() }));

const patient = {
  base: "/v1/me/profiles/first",
  self: false,
  book: true,
  manage: true,
  medical: true,
  version: "1",
  label: "Мария",
  denied: vi.fn(),
};
const props = { token: "test", onStep: vi.fn(), onVisit: vi.fn(), onBook: vi.fn() };
const when = "2026-03-01T10:00:00Z";
const visit: MyAppointment = {
  name: "appointments/one",
  status: "COMPLETED",
  startsAt: when,
  publicKey: "doctor",
  service: {
    code: "svc",
    displayName: "Приём",
    priceKopecks: "250050",
    currency: "RUB",
    durationMinutes: 45,
    step: "steps/1",
    ordinal: 1,
  },
  summary: {
    diagnosis: "Итог врача",
    publishedAt: when,
    studies: [
      { study: "Анализ А", status: "AVAILABLE", publishedAt: when, conclusion: "Проверено" },
      { study: "Анализ Б", status: "CORRECTION", changedAt: when, conclusion: "Старое заключение" },
    ],
  },
};
const course: Model<"Course"> = {
  name: "courses/1",
  appointment: "appointments/one",
  code: "svc",
  displayName: "Физиотерапия",
  status: "ACTIVE",
  publishedAt: when,
  steps: [
    { ordinal: 1, name: "steps/1", status: "COMPLETED", performedAt: when },
    { ordinal: 2, name: "steps/2", status: "COMPLETED", performedAt: when },
    {
      ordinal: 3,
      name: "steps/3",
      status: "BOOKED",
      startsAt: when,
      appointment: "appointments/three",
    },
    { ordinal: 4, name: "steps/4", status: "AVAILABLE", etag: "4" },
    { ordinal: 5, name: "steps/5", status: "AVAILABLE", etag: "5" },
  ],
};

beforeEach(() => {
  vi.mocked(useRecipient).mockReturnValue(patient);
  vi.mocked(portal).mockReset();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function health() {
  return <Health {...props} />;
}

test("course: факты отдельно от плана, в запись передаётся версия шага без цены", async () => {
  vi.mocked(portal).mockResolvedValue({ items: [course] });
  render(health());
  expect(await screen.findByText("Выполнено 2 из 5")).toBeVisible();
  expect(screen.getByText(/Запланировано: 1/)).toHaveTextContent("Выбрать время: 2");
  fireEvent.click(screen.getByRole("button", { name: /Выбрать время для шага 4/ }));
  expect(props.onStep).toHaveBeenCalledWith({ code: "svc", step: "steps/4", stepEtag: "4" });
  fireEvent.click(screen.getByRole("button", { name: "Открыть визит шага 3" }));
  expect(props.onVisit).toHaveBeenCalledWith("appointments/three");
  expect(portal).toHaveBeenCalledWith(props.token, `${patient.base}/courses`);
});

test("course: остановленный курс сохраняет факты, закрытие без факта требует сверки", async () => {
  vi.mocked(portal).mockResolvedValue({
    items: [
      {
        ...course,
        status: "STOPPED",
        steps: [
          course.steps?.[0],
          { name: "steps/2", ordinal: 2, status: "NEEDS_REVIEW" },
          { name: "steps/3", ordinal: 3, status: "CANCELLED" },
        ],
      },
    ],
  });
  render(health());
  expect(await screen.findByText("Выполнено 1 из 3")).toBeVisible();
  expect(screen.getByText(/Шаг 2 · Нужна сверка/)).toBeVisible();
  expect(screen.getByText(/Шаг 3 · Отменено/)).toBeVisible();
  expect(screen.queryByRole("button", { name: /Выбрать время/ })).toBeNull();
});

test("course: следующий шаг для себя и свежая выдача из закрытого визита", async () => {
  vi.mocked(useRecipient).mockReturnValue({ ...patient, base: "/v1/me", self: true });
  vi.mocked(portal)
    .mockResolvedValueOnce({ items: [{ ...course, steps: course.steps?.slice(3) }] })
    .mockResolvedValue({ items: [visit] });
  render(
    <>
      <NextStep {...props} />
      <Visits {...props} mode="home" />
    </>,
  );
  expect(await screen.findByText("Новые материалы")).toBeVisible();
  expect(portal).toHaveBeenCalledWith(props.token, "/v1/me/courses");
  fireEvent.click(await screen.findByRole("button", { name: /Выбрать время для шага 4/ }));
  expect(props.onStep).toHaveBeenCalledWith({ code: "svc", step: "steps/4", stepEtag: "4" });
  fireEvent.click(screen.getByRole("button", { name: /Анализ А/ }));
  expect(props.onVisit).toHaveBeenCalledWith(visit.name);
  expect(screen.queryByText("Анализ Б")).toBeNull();
});

test("family: BOOK не раскрывает материалы, названия исследований и действия управления", async () => {
  vi.mocked(useRecipient).mockReturnValue({ ...patient, medical: false, manage: false });
  vi.mocked(portal).mockResolvedValue({ items: [visit] });
  const view = render(
    <>
      <NextStep {...props} />
      <Health {...props} />
      <Visits {...props} mode="home" />
    </>,
  );
  await screen.findByText("Предстоящих записей нет");
  expect(portal).toHaveBeenCalledTimes(1);
  expect(screen.queryByText(/Анализ|Материалы визита|Исправление на проверке/)).toBeNull();
  vi.mocked(portal).mockResolvedValue({
    ...visit,
    status: "BOOKED",
    startsAt: "2099-01-01T00:00:00Z",
  });
  view.rerender(<Visits {...props} mode="detail" name={visit.name} />);
  await screen.findByText("Вы записаны");
  expect(screen.queryByText(/Итог врача|Анализ|Отменить запись|Перенести/)).toBeNull();
});

test("family: только MEDICAL позволяет читать исследования, но не бронировать", async () => {
  vi.mocked(useRecipient).mockReturnValue({ ...patient, book: false, manage: false });
  vi.mocked(portal)
    .mockResolvedValueOnce({ items: [course] })
    .mockResolvedValue({ items: [visit] });
  render(health());
  await screen.findByText("Физиотерапия");
  expect(screen.queryByText(/Выбрать время/)).toBeNull();
  expect(screen.queryByRole("button", { name: /Открыть визит шага/ })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Исследования" }));
  await screen.findByText("Анализ Б");
  expect(screen.queryByText("Старое заключение")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Открыть визит .*Анализ А/ }));
  expect(props.onVisit).toHaveBeenCalledWith(visit.name);
});

test("family: при потере BOOK и MANAGE остаются материалы без цены, действий и истории", async () => {
  const full = { ...visit, events: [{ action: "CREATED", occurredAt: when }] };
  vi.mocked(portal).mockResolvedValue(full);
  const detail = <Visits {...props} mode="detail" name={visit.name} />;
  const view = render(detail);
  await screen.findByText("История визита");
  expect(screen.getByText(/₽/)).toBeVisible();
  expect(screen.getByText("Записаться повторно")).toBeVisible();
  vi.mocked(useRecipient).mockReturnValue({ ...patient, book: false, manage: false });
  view.rerender(<Visits {...props} mode="detail" name={visit.name} />);
  await screen.findByText(/Итог врача/);
  expect(screen.queryByText(/₽|45 мин|История визита|Записаться повторно|Шаг 1/)).toBeNull();
  vi.mocked(portal).mockResolvedValue({ items: [full] });
  view.rerender(<Visits {...props} mode="home" />);
  await screen.findByText("Новые материалы");
  expect(screen.queryByText(/Ближайшая запись|Что изменилось|Записаться/)).toBeNull();
  view.rerender(<Visits {...props} mode="visits" />);
  await screen.findByText("Материалы визитов");
  expect(screen.queryByRole("group", { name: /Период/ })).toBeNull();
});

test.each(["BOOK", "MANAGE", "BOOK+MANAGE"])(
  "family: %s без MEDICAL не раскрывает курс",
  async (permission) => {
    vi.mocked(useRecipient).mockReturnValue({
      ...patient,
      medical: false,
      book: permission.includes("BOOK"),
      manage: permission.includes("MANAGE"),
    });
    vi.mocked(portal).mockResolvedValue({
      ...visit,
      performedAt: when,
      service: { ...visit.service, displayName: "Скрытая процедура", course: course.name },
    });
    render(<Visits {...props} mode="detail" name={visit.name} />);
    await screen.findByText(/45 мин · 2 500,50 ₽/);
    expect(
      screen.queryByText(/Скрытая процедура|Шаг|курс|процедуры|Услуга оказана|Итог врача/i),
    ).toBeNull();
  },
);

test("family: смена получателя игнорирует поздний ответ, отказ убирает даже старый снимок", async () => {
  let finish!: (value: unknown) => void;
  vi.mocked(portal)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({ items: [{ ...course, displayName: "Второй курс" }] })
    .mockRejectedValue(Object.assign(new Error(), { code: 7 }));
  const view = render(health());
  vi.mocked(useRecipient).mockReturnValue({
    ...patient,
    base: "/v1/me/profiles/second",
    label: "Пётр",
  });
  view.rerender(health());
  await screen.findByText("Второй курс");
  await act(async () => finish({ items: [course] }));
  expect(screen.queryByText("Физиотерапия")).toBeNull();
  fireEvent.focus(window);
  await waitFor(() => expect(patient.denied).toHaveBeenCalledOnce());
  expect(screen.queryByText("Второй курс")).toBeNull();
});

test("catalog: снимок услуги и факт не подменяют друг друга, у старой записи нет нулевой цены", async () => {
  vi.mocked(portal)
    .mockResolvedValueOnce(visit)
    .mockResolvedValueOnce({ ...visit, service: undefined, summary: undefined });
  const view = render(<Visits {...props} mode="detail" name={visit.name} />);
  await screen.findByText(/45 мин · 2 500,50 ₽/);
  expect(screen.getByText(/Выполнение процедуры не подтверждено/)).toBeVisible();
  view.rerender(<Visits {...props} mode="detail" name="appointments/old" />);
  await screen.findByText("Приём завершён");
  expect(screen.queryByText(/₽/)).toBeNull();
});
