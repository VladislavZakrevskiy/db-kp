import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ThemeProvider } from "@gravity-ui/uikit";
import { afterEach, expect, test, vi, type Mock } from "vitest";
import { kopecks, rubles } from "../model/catalog";
import { Catalog } from "./catalog";

// Vitest externalizes Gravity's ESM and Node cannot import its CSS. Keep real
// controls and skip only stylesheet loading during the synchronous CJS import.
vi.mock("@gravity-ui/uikit", async () => {
  const { createRequire } = await import("node:module");
  const load = createRequire(import.meta.url);
  const previous = load.extensions[".css"];
  load.extensions[".css"] = () => {};
  try {
    return load("@gravity-ui/uikit");
  } finally {
    if (previous) load.extensions[".css"] = previous;
    else delete load.extensions[".css"];
  }
});

const service = {
  code: "A",
  displayName: "Приём",
  kind: "Осмотр",
  active: true,
  etag: "4",
  requiresReferral: true,
  preparation: "Натощак",
};
const terms = {
  service,
  price: { priceKopecks: "10005", durationMinutes: 45, validFrom: "2026-01-01" },
  version: "v1",
};
const grant = {
  name: "doctorServices/1",
  doctor: "staff/1",
  code: "A",
  etag: "2",
  validFrom: "2026-01-01",
};
const list = {
  canManage: true,
  items: [terms, { service: { ...service, code: "B", active: false } }],
};
const response = (data: unknown, status = 200) => Response.json(data, { status });

function open(theme: "light" | "dark" = "light") {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("matchMedia", (media: string) =>
    Object.assign(new EventTarget(), {
      media,
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  render(
    <ThemeProvider theme={theme}>
      <Catalog
        staff={[{ name: "staff/1", role: "doctor", active: true, fullName: "Анна" }]}
        directoryLoading={false}
      />
    </ThemeProvider>,
  );
  return fetch;
}
afterEach(() => vi.unstubAllGlobals());

async function select(fetch: Mock<typeof globalThis.fetch>) {
  fetch.mockResolvedValueOnce(response(list)).mockResolvedValueOnce(response({ items: [grant] }));
  fireEvent.click(screen.getByText(/Каталог услуг и допуски/));
  fireEvent.click(await screen.findByText(/100,05 ₽ · 45 мин · версия v1/));
  await screen.findByText(/Анна ·/);
  expect(fetch.mock.calls[0]?.[0]).toContain("services?includeInactive=true");
  expect(fetch.mock.calls[1]?.[0]).toBe("/v1/doctorServices?code=A");
}

test.each([response({ ...list, canManage: false }), response({ code: 7 }, 403)])(
  "Не открывает управление без допуска %#",
  async (result) => {
    open().mockResolvedValueOnce(result);
    fireEvent.click(screen.getByText(/Каталог услуг и допуски/));
    expect(await screen.findByText(/Нет разрешения/)).toBeVisible();
    expect(screen.queryByText("Новая услуга")).toBeNull();
    expect(screen.queryByText(/Приём/)).toBeNull();
  },
);

test("Исправление цены и повтор публикации без дублирования команды", async () => {
  const fetch = open("dark");
  await select(fetch);
  expect(screen.getByText("Нет цены на эту дату")).toBeVisible();
  fireEvent.click(screen.getByText("Новая версия"));
  const input = screen.getByLabelText("Цена, ₽");
  const start = screen.getByLabelText("С (МСК)");
  const end = screen.getByLabelText("До (не включая, МСК)");
  expect(start).toBeRequired();
  expect(screen.getByLabelText("Условия на дату (МСК)")).toBeDisabled();
  fireEvent.change(start, { target: { value: "2028-03-01" } });
  fireEvent.change(end, { target: { value: "2028-04-01" } });
  const submit = screen.getByText("Опубликовать");
  fireEvent.change(input, { target: { value: "1,234" } });
  fireEvent.click(submit);
  expect(await screen.findByText(/Не больше двух/)).toBeVisible();
  fireEvent.change(input, { target: { value: "15,09" } });
  fetch
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(response({ version: "v2" }))
    .mockResolvedValueOnce(response(list))
    .mockResolvedValueOnce(response({ items: [] }));
  fireEvent.click(submit);
  await screen.findByText(/Нет связи/);
  expect(input).toHaveValue("15,09");
  expect(start).toHaveValue("2028-03-01");
  expect(end).toHaveValue("2028-04-01");
  fireEvent.click(submit);
  await screen.findByText(/Версия: v2/);
  const [url, init] = fetch.mock.calls[2]!;
  expect(url).toBe("/v1/services:publish");
  expect(JSON.parse(String(init?.body))).toMatchObject({
    service,
    price: {
      priceKopecks: "1509",
      currency: "RUB",
      validFrom: "2028-03-01",
      validTo: "2028-04-01",
    },
    requestId: expect.any(String),
  });
  expect(fetch.mock.calls[3]?.[1]?.body).toBe(init?.body);
});

test("Проверяет период и предупреждает о записях при сокращении допуска", async () => {
  const fetch = open();
  await select(fetch);
  fireEvent.click(screen.getByText("Изменить срок"));
  const end = screen.getByLabelText(/До \(не включая/);
  fireEvent.change(end, { target: { value: grant.validFrom } });
  fireEvent.click(screen.getByText("Сохранить допуск"));
  await screen.findByText(/более позднюю дату/);
  fireEvent.change(end, { target: { value: "2027-01-01" } });
  fetch
    .mockResolvedValueOnce(response({ affectedBookings: 3 }))
    .mockResolvedValueOnce(response(list))
    .mockResolvedValueOnce(response({ items: [] }));
  fireEvent.click(screen.getByText("Сохранить допуск"));
  await screen.findByText(/Требуют внимания: 3/);
  expect(fetch.mock.calls[2]?.[0]).toBe("/v1/doctorServices:set");
  expect(JSON.parse(String(fetch.mock.calls[2]?.[1]?.body))).toMatchObject({
    resource: { ...grant, validTo: "2027-01-01" },
    requestId: expect.any(String),
  });
});

test.each([7, 10])("Отказ при публикации: код %i", async (code) => {
  const fetch = open();
  await select(fetch);
  fireEvent.click(screen.getByText("Новая версия"));
  fetch.mockResolvedValueOnce(response({ code }, code === 7 ? 403 : 409));
  fireEvent.click(screen.getByText("Опубликовать"));
  if (code === 7) {
    await screen.findByText(/Нет разрешения/);
    expect(screen.queryByText("Опубликовать")).toBeNull();
  } else {
    await screen.findByText(/Данные изменились/);
    expect(screen.getByLabelText("Цена, ₽")).toBeDisabled();
    fetch.mockResolvedValueOnce(response({ canManage: true, items: [] }));
    fireEvent.click(screen.getByText(/Загрузить актуальные/));
    await waitFor(() => expect(screen.getByText("Услуг пока нет.")).toBeVisible());
  }
});

test.each(["Отозвать", "Отключить услугу"])("Подтверждение: %s", async (label) => {
  const fetch = open();
  await select(fetch);
  const revoke = label === "Отозвать";
  fetch
    .mockResolvedValueOnce(response({ affectedBookings: 1 }))
    .mockResolvedValueOnce(response(list))
    .mockResolvedValueOnce(response({ items: [] }));
  fireEvent.click(screen.getByText(label));
  const dialog = await screen.findByRole("dialog");
  expect(fetch).toHaveBeenCalledTimes(2);
  fireEvent.click(within(dialog).getByRole("button", { name: revoke ? "Отозвать" : "Отключить" }));
  await screen.findByText(revoke ? /Требуют внимания: 1/ : /Услуга отключена/);
  const [url, init] = fetch.mock.calls[2]!;
  expect(url).toBe(revoke ? "/v1/doctorServices:set" : "/v1/services:disable");
  expect(JSON.parse(String(init?.body))).toMatchObject({
    requestId: expect.any(String),
    ...(revoke ? { resource: { ...grant, revoked: true } } : { code: "A", etag: "4" }),
  });
});

test("Копейки не округляются на границах int64", () => {
  expect(kopecks("0.01")).toBe("1");
  expect(rubles("0")).toBe("0,00");
  expect(kopecks("92233720368547758,07")).toBe("9223372036854775807");
  expect(() => kopecks("92233720368547758,08")).toThrow();
});
