import { webcrypto } from "node:crypto";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { render } from "../../test/doctor-gravity";
import { Booking } from "./Booking";
import { useRecipient } from "./family";

vi.mock("./family", () => ({ useRecipient: vi.fn() }));
const child = { self: false, book: true, medical: true, manage: true, version: "1", label: "Вера",
  base: "/v1/me/profiles/child", denied: vi.fn() };
const adult = { ...child, self: true, label: "Я", base: "/v1/me" };
const publicKey = "doctor";
const startsAt = "2026-07-07T07:15:00Z";
const general = "2026-07-07T07:30:00Z";
const step = { code: "svc", step: "steps/1", stepEtag: "step-version" };
const profile = { fullName: "Пациент", phone: "123", birthDate: "1990-01-01" };
const onDone = vi.fn();
const onProfile = vi.fn();
const post = vi.fn<(path: string, body: unknown) => Promise<Response>>();
const reads: string[] = [];
const moveRead = vi.fn<(path: string, init: RequestInit) => Promise<Response>>();
const snapshot = { code: "svc", displayName: "Исходная", durationMinutes: 60, priceKopecks: "10000", currency: "RUB" };
const appointment = { name: "appointments/1", publicKey, status: "BOOKED", startsAt: general, etag: "a1",
  doctorFullName: "Иван Иванов", specialty: "Терапевт", service: snapshot };
let version: string;
let requiresReferral: boolean;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-07-06T09:00:00Z"));
  vi.stubGlobal("crypto", webcrypto);
  vi.mocked(useRecipient).mockReturnValue(child);
  reads.length = 0;
  moveRead.mockReset().mockImplementation(async (path) => Response.json({
    terms: { service: { code: snapshot.code, displayName: snapshot.displayName }, price: {
      durationMinutes: snapshot.durationMinutes, priceKopecks: snapshot.priceKopecks, currency: snapshot.currency,
    } },
    items: path.endsWith("2026-07-07") ? [{ publicKey, startsAt: [general, startsAt] }] : [],
  }));
  version = "v1";
  requiresReferral = false;
  post.mockReset().mockResolvedValue(Response.json({ name: "appointments/1" }));
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (init.method === "POST") return post(path, JSON.parse(String(init.body)));
    reads.push(path);
    if (path.startsWith("/v1/me/")) return moveRead(path, init);
    const service = { code: "svc", displayName: "Консультация", preparation: "Натощак", requiresReferral };
    const price = version ? { currency: "RUB", priceKopecks: version === "v1" ? "250050" : "320000", durationMinutes: 45 } : undefined;
    const terms = { version, service, price };
    if (path.startsWith("/v1/services?")) return Response.json({ items: [terms] });
    const priced = path.startsWith("/v1/services/svc/availability?");
    const doctor = { publicKey, fullName: priced ? undefined : "Иван Иванов", specialty: "Терапевт", startsAt: [priced ? startsAt : general] };
    return Response.json({ terms: priced ? terms : undefined, items: path.endsWith("2026-07-07") ? [doctor] : [] });
  });
});
afterEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function form(props: Partial<ComponentProps<typeof Booking>> = {}) {
  return <Booking token="token" onProfile={onProfile} onDone={onDone} onCourses={vi.fn()} {...props} />;
}
const button = (name: string | RegExp) => screen.findByRole("button", { name });
async function selectService() {
  fireEvent.click(await button(/Консультация/));
  fireEvent.click(await button(/Иван Иванов/));
}
const confirm = () => fireEvent.click(screen.getByRole("button", { name: "Подтвердить запись" }));

test("от врача: ребёнку нужна услуга, новое согласие после смены цены сохраняет старт", async () => {
  post.mockImplementationOnce(async () => {
    version = "v2";
    return Response.json({ code: 10 }, { status: 409 });
  });
  render(form());
  fireEvent.click(await button(/Иван Иванов/));
  expect(screen.queryByRole("button", { name: "10:30" })).toBeNull();
  fireEvent.click(await button(/Консультация/));
  expect(reads.some((url) => url.includes("publicKey=doctor"))).toBe(true);
  fireEvent.click(await button("10:15"));
  expect(post).not.toHaveBeenCalled();
  confirm();
  const accept = await button("Подтвердить новые условия");
  const check = screen.getByRole("region", { name: "Проверьте запись" });
  expect(check).toHaveTextContent(/2 500,50 ₽.*3 200 ₽/);
  expect(check).toHaveTextContent("Натощак");
  expect(check).toHaveTextContent("Вера");
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(accept);
  await waitFor(() => expect(onDone).toHaveBeenCalledWith("appointments/1"));
  expect(post).toHaveBeenLastCalledWith(`${child.base}/appointments`, {
    publicKey, startsAt, option: { code: "svc", version: "v2" }, requestId: expect.any(String),
  });
  expect(sessionStorage.length).toBe(0);
});

test.each([true, false])("от услуги: нет записи без назначения или цены, направление=%s", async (referral) => {
  requiresReferral = referral;
  if (!referral) version = "";
  render(form());
  await selectService();
  await screen.findByText(referral ? /Нужно назначение врача/ : /Стоимость и длительность не подтверждены/);
  expect(screen.queryByRole("button", { name: "10:15" })).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

test("шаг курса и версия тарифа передаются вместе, после потери ответа повтор идентичен", async () => {
  requiresReferral = true;
  post.mockRejectedValueOnce(new Error("offline"));
  render(form({ step }));
  fireEvent.click(await button(/Иван Иванов/));
  fireEvent.click(await button("10:15"));
  confirm();
  const retry = await button("Повторить исходную команду");
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(`${child.base}/appointments`, {
    publicKey, startsAt, requestId: expect.any(String), option: { ...step, version: "v1" },
  });
  fireEvent.click(retry);
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
});

test("у доступного шага при смене цены остаётся выбор времени, но требуется новое согласие", async () => {
  moveRead.mockResolvedValueOnce(Response.json({ items: [{ status: "ACTIVE", steps: [
    { name: step.step, etag: step.stepEtag, status: "AVAILABLE" },
  ] }] }));
  post.mockImplementationOnce(async () => {
    version = "v2";
    return Response.json({ code: 10 }, { status: 409 });
  });
  render(form({ step }));
  fireEvent.click(await button(/Иван Иванов/));
  fireEvent.click(await button("10:15"));
  confirm();
  const accept = await button("Подтвердить новые условия");
  expect(screen.getByRole("region", { name: "Проверьте запись" })).toHaveTextContent(/10:15.*2 500,50 ₽.*3 200 ₽/);
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(accept);
  await waitFor(() => expect(post).toHaveBeenLastCalledWith(`${child.base}/appointments`, {
    publicKey, startsAt, requestId: expect.any(String), option: { ...step, version: "v2" },
  }));
});

test("смена версии полномочий удаляет отложенную команду; отзыв закрывает форму", async () => {
  post.mockRejectedValueOnce(new Error("offline"));
  const view = render(form({ step }));
  fireEvent.click(await button(/Иван Иванов/));
  fireEvent.click(await button("10:15"));
  confirm();
  await button("Повторить исходную команду");
  expect(sessionStorage.length).toBe(1);
  vi.mocked(useRecipient).mockReturnValue({ ...child, version: "2" });
  view.rerender(form({ step }));
  fireEvent.click(await button(/Иван Иванов/));
  expect(sessionStorage.length).toBe(0);
  post.mockResolvedValueOnce(Response.json({ code: 7 }, { status: 403 }));
  fireEvent.click(await button("10:15"));
  confirm();
  await screen.findByText(/Доступ к записи закрыт/);
  expect(child.denied).toHaveBeenCalledOnce();
  expect(sessionStorage.length).toBe(0);
});

test("перенос по MANAGE: исходный снимок, без новой услуги и цены в команде", async () => {
  vi.mocked(useRecipient).mockReturnValue({ ...child, book: false });
  const { name } = appointment;
  render(form({ appointment }));
  const slot = await button("10:15");
  expect(screen.queryByRole("button", { name: "10:30" })).toBeNull();
  expect(reads).toEqual(Array.from({ length: 8 }, (_, i) =>
    `${child.base}/${name}/availability?date=2026-07-${String(i + 6).padStart(2, "0")}`));
  expect(moveRead).toHaveBeenCalledWith(`${child.base}/${name}/availability?date=2026-07-07`,
    expect.objectContaining({ method: "GET", headers: { Authorization: "Bearer token" } }));
  fireEvent.click(slot);
  const title = screen.getByRole("heading", { name: "Проверьте перенос" });
  expect(title).toHaveFocus();
  fireEvent.keyDown(title, { key: "Escape" });
  expect(slot).toHaveFocus();
  fireEvent.click(slot);
  const check = screen.getByRole("region", { name: "Проверьте перенос" });
  expect(check).toHaveTextContent("60 мин · 100 ₽");
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(within(check).getByRole("button", { name: "Подтвердить перенос" }));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith(name));
  expect(post).toHaveBeenCalledWith(`${child.base}/${name}:reschedule`, { startsAt, etag: "a1", requestId: expect.any(String) });
});

test("личный перенос без действующего тарифа; смена получателя сбрасывает подтверждение", async () => {
  vi.mocked(useRecipient).mockReturnValue(adult);
  version = "";
  const view = render(form({ appointment, profile }));
  fireEvent.click(await button("10:15"));
  expect(reads).toContain("/v1/me/appointments/1/availability?date=2026-07-07");
  expect(screen.getByRole("region", { name: "Проверьте перенос" })).toHaveTextContent("60 мин · 100 ₽");
  const signals = moveRead.mock.calls.map(([, request]) => request.signal);
  moveRead.mockImplementation(async () => Response.json({ code: 9 }, { status: 400 }));
  vi.mocked(useRecipient).mockReturnValue(child);
  view.rerender(form({ appointment }));
  await screen.findByText(/Перенос онлайн недоступен. Обратитесь в регистратуру/);
  expect(signals.every((signal) => signal?.aborted)).toBe(true);
  expect(reads).toContain(`${child.base}/appointments/1/availability?date=2026-07-07`);
  expect(screen.queryByRole("button", { name: "Подтвердить перенос" })).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

test("отказ в персональном расписании прекращает выдачу без публичного обхода", async () => {
  moveRead.mockImplementation(async () => Response.json({ code: 7 }, { status: 403 }));
  render(form({ appointment }));
  await screen.findByText(/Доступ к записи закрыт/);
  expect(child.denied).toHaveBeenCalledOnce();
  expect(reads.every((url) => url.startsWith(`${child.base}/appointments/1/availability?`))).toBe(true);
  expect(post).not.toHaveBeenCalled();
});

test("простой перенос использует только публичную сетку, не меняет старт без подтверждения", async () => {
  vi.mocked(useRecipient).mockReturnValue(adult);
  render(form({ appointment: { ...appointment, service: undefined, startsAt: startsAt }, profile }));
  fireEvent.click(await button("10:30"));
  expect(reads.every((url) => url.startsWith("/v1/public/availability?date="))).toBe(true);
  expect(screen.getByRole("region", { name: "Проверьте перенос" })).toHaveTextContent("10:30 МСК · 30 минут");
  expect(post).not.toHaveBeenCalled();
});

test("личный старт из лендинга не заменяется платной услугой", async () => {
  vi.mocked(useRecipient).mockReturnValue(adult);
  render(form({ profile, initialChoice: { publicKey, startsAt: general } }));
  fireEvent.click(await button("Подтвердить запись"));
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(post).toHaveBeenCalledWith("/v1/me/appointments", { publicKey, startsAt: general, requestId: expect.any(String) });
});
