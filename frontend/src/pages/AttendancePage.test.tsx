import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { makeEmployee, makeUser } from "@/test/fixtures";
import AttendancePage from "./AttendancePage";

const mocks = vi.hoisted(() => ({ auth: { user: null as unknown }, employees: {} as Record<string, unknown> }));
vi.mock("@/context/AuthContext", () => ({ useAuthContext: () => mocks.auth }));
vi.mock("@/hooks/useEmployees", () => ({ useEmployees: () => mocks.employees }));
vi.mock("@/context/DateContext", () => {
  const value = { selectedDate: new Date(2026, 0, 5), setSelectedDate: () => {} };
  return { useDateContext: () => value };
});
vi.mock("@/context/EmployeeContext", () => ({ useEmployeeContext: () => ({ openProfile: () => {} }) }));
vi.mock("@/components/common/DateHeader", () => ({ DateHeader: () => null }));
vi.mock("@/components/employees/modals", () => ({
  BulkStatusUpdateModal: () => null,
  StatusUpdateModal: () => null,
  StatusHistoryModal: () => null,
  ExportReportDialog: () => null,
}));
// Stands in for the filter window: applies only a service type
vi.mock("@/components/employees/modals/FilterModal", () => ({
  FilterModal: ({ onApply }: { onApply: (filters: { serviceTypes: string[] }) => void }) => (
    <button onClick={() => onApply({ serviceTypes: ["2"] })}>apply service type</button>
  ),
}));

describe("AttendancePage", () => {
  beforeEach(() => {
    mocks.auth = { user: makeUser({ is_admin: true }) };
    mocks.employees = {
      employees: [
        makeEmployee({ id: 11, first_name: "אבי", last_name: "כהן", service_type_id: 1 }),
        makeEmployee({ id: 12, first_name: "רות", last_name: "מזרחי", service_type_id: 2 }),
      ],
      loading: false,
      fetchEmployees: vi.fn(),
      getStructure: vi.fn(async () => []),
      getStatusTypes: vi.fn(async () => []),
      getServiceTypes: vi.fn(async () => []),
      getEmployeeById: vi.fn(async () => null),
      verifyRoster: vi.fn(),
    };
  });

  const renderPage = () =>
    render(
      <MemoryRouter>
        <AttendancePage />
      </MemoryRouter>,
    );

  it("lists the employees of the selected day", async () => {
    renderPage();
    expect((await screen.findAllByText(/אבי כהן/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/רות מזרחי/).length).toBeGreaterThan(0);
    expect((mocks.employees.fetchEmployees as ReturnType<typeof vi.fn>).mock.calls[0][6]).toBe("2026-01-05");
  });

  it("narrows the list and remembers the choice when only a service type is picked", async () => {
    renderPage();
    await screen.findAllByText(/אבי כהן/);
    await userEvent.click(screen.getByText("apply service type"));

    await waitFor(() => expect(screen.queryByText(/אבי כהן/)).not.toBeInTheDocument());
    expect(screen.getAllByText(/רות מזרחי/).length).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem("attendance_filters")!).serviceTypeIds).toEqual(["2"]);
  });
});
