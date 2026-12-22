import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "../../../test/doctor-gravity";
import { resultsCommands } from "../model/commands";
import { ReviewEditor } from "./review-editor";

it.each([true, false])(
  "заключение привязано к выбранному результату, выдача = %s",
  async (publish) => {
    const save = vi.spyOn(resultsCommands, "createReview").mockResolvedValue({ version: 1 });
    render(
      <ReviewEditor
        result="results/42"
        resultVersion={7}
        resultText="Показатель 12"
        version={0}
        isAllowed
        reload={vi.fn()}
      />,
    );
    const field = screen.getByLabelText("Заключение врача");
    fireEvent.change(field, { target: { value: "Черновик" } });
    expect(screen.getByText("Показатель 12")).toBeVisible();
    const check = screen.getByRole("checkbox", {
      name: /заключение версии 1 к результату версии 7/,
    });
    expect(check).not.toBeChecked();
    fireEvent.click(check);
    expect(check).toBeChecked();
    fireEvent.change(field, { target: { value: "Норма" } });
    expect(check).not.toBeChecked();
    if (publish) fireEvent.click(check);
    fireEvent.click(screen.getByText("Рассмотреть результат"));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        etag: "0",
        resource: { result: "results/42", conclusion: "Норма", correctionReason: "" },
        ...(publish ? { publishToPatient: true } : {}),
      }),
    );
  },
);
