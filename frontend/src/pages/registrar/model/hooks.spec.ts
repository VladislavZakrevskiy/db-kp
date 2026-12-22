import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { useAction, useDraft } from "../../../shared/lib";

test("useDraft обновляет черновик и не делит состояние между экземплярами", () => {
  const first = renderHook(() => useDraft({ reason: "" }));
  const second = renderHook(() => useDraft({ reason: "" }));

  act(() => first.result.current[1]({ reason: "конфликт" }));

  expect(first.result.current[0]).toEqual({ reason: "конфликт" });
  expect(second.result.current[0]).toEqual({ reason: "" });
});

test("изменение назначения сохраняет протокол приёма в черновике", () => {
  const { result } = renderHook(() => useDraft({ protocol: { diagnosis: "" }, study: "" }));
  act(() => {
    result.current[1]({ protocol: { diagnosis: "Диагноз" } });
    result.current[1]({ study: "Анализ крови" });
  });
  expect(result.current[0]).toEqual({ protocol: { diagnosis: "Диагноз" }, study: "Анализ крови" });
});

test("useAction сохраняет сообщение об ошибке до новой команды", async () => {
  const { result } = renderHook(() => useAction());

  await act(async () => {
    result.current.run(async () => {
      throw new Error("Связь прервана. Проверьте состояние операции.");
    });
  });
  await waitFor(() => expect(result.current.busy).toBe(false));
  expect(result.current.error).toBe(
    "Связь прервана. Проверьте состояние операции.",
  );

  act(() => result.current.setNote("Сотрудник сохранён."));
  expect(result.current.note).toBe("Сотрудник сохранён.");
  expect(result.current.error).toBe(
    "Связь прервана. Проверьте состояние операции.",
  );
});

test("повторная отправка блокируется до окончания команды, отмена не показывает ошибку", async () => {
  const { result } = renderHook(() => useAction());
  const command = vi.fn(async () => {
    throw new DOMException("Отмена", "AbortError");
  });

  await act(async () => {
    await Promise.all([result.current.run(command), result.current.run(command)]);
  });
  expect(command).toHaveBeenCalledTimes(1);
  expect(result.current.error).toBe("");
  expect(result.current.busy).toBe(false);
  await act(() => result.current.run(command));
  expect(command).toHaveBeenCalledTimes(2);
});
