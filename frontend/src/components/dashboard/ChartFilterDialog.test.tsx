import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChartFilterDialog } from "./ChartFilterDialog";

it("applies the picked level without rebuilding the options", async () => {
  const onApplyFilter = vi.fn();
  render(<ChartFilterDialog open onOpenChange={() => {}} onApplyFilter={onApplyFilter} />);

  const option = screen.getByText("פילוח מדורי");
  await userEvent.click(option);
  expect(screen.getByText("פילוח מדורי")).toBe(option);

  await userEvent.click(screen.getByRole("button", { name: "עדכן תצוגת גרף" }));
  expect(onApplyFilter).toHaveBeenCalledWith("section");
});
