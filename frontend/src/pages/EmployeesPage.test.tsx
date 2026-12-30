import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { makeEmployee, makeUser } from "@/test/fixtures";
import EmployeesPage from "./EmployeesPage";

const mocks = vi.hoisted(() => ({ auth: { user: null as unknown }, employees: {} as Record<string, unknown> }));
vi.mock("@/context/AuthContext", () => ({ useAuthContext: () => mocks.auth }));
vi.mock("@/hooks/useEmployees", () => ({ useEmployees: () => mocks.employees }));
vi.mock("@/context/EmployeeContext", () => ({ useEmployeeContext: () => ({ openProfile: () => {} }) }));
vi.mock("@/components/employees/modals", () => ({ FilterModal: () => null, ImportEmployeesModal: () => null }));

describe("EmployeesPage", () => {
  beforeEach(() => {
    mocks.auth = { user: makeUser() };
    mocks.employees = {
      employees: [
        makeEmployee({ id: 11, first_name: "אבי", last_name: "כהן" }),
        makeEmployee({ id: 12, first_name: "רות", last_name: "מזרחי" }),
      ],
      loading: false,
      fetchEmployees: vi.fn(async () => {}),
    };
  });

  it("loads the employees and narrows them by name", async () => {
    render(
      <MemoryRouter>
        <EmployeesPage />
      </MemoryRouter>,
    );
    expect(mocks.employees.fetchEmployees).toHaveBeenCalled();
    expect((await screen.findAllByText(/אבי כהן/)).length).toBeGreaterThan(0);

    await userEvent.type(screen.getAllByRole("textbox")[0], "רות");
    await waitFor(() => expect(screen.queryByText(/אבי כהן/)).not.toBeInTheDocument());
    expect(screen.getAllByText(/רות מזרחי/).length).toBeGreaterThan(0);
  });
});
