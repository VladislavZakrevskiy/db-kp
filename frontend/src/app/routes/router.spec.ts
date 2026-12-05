import { createMemoryHistory } from "@tanstack/react-router";
import { expect, test, vi } from "vitest";

import { createAppRouter } from "../router";

vi.mock("@gravity-ui/uikit", () => ({
  Alert: () => null,
  Button: () => null,
  Label: () => null,
}));

test("роутер: гость с /doctor попадает на /login?next=", async () => {
  const probe = createAppRouter(
    createMemoryHistory({
      initialEntries: ["/doctor?date=2026-12-20&encounter=encounters-e1"],
    }),
  );

  await probe.load();

  expect(probe.state.location.pathname).toBe("/login");
  expect(probe.state.location.search).toEqual({
    next: "/doctor?date=2026-12-20&encounter=encounters-e1",
  });
});
