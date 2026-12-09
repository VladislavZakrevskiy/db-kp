import { renderHook, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";

import { useLiveList } from "./live";

test("totalCount из ответа превращается в число страниц для Pages", async () => {
  const { result } = renderHook(() =>
    useLiveList({
      load: async () => ({
        items: [{ id: "1" }],
        nextPageToken: "t2",
        totalCount: 51,
      }),
      query: {},
      revision: 0,
    }),
  );

  await waitFor(() => expect(result.current.total).toBe(51));
  expect(result.current.totalPages).toBe(3);
  expect(result.current.page).toBe(1);
  expect(result.current.hasNext).toBe(true);
});
