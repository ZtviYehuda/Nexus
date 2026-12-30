import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, waitFor } from "@testing-library/react";
import type { AuthUser } from "@/types/auth.types";
import { makeUser } from "@/test/fixtures";
import { AppRouter, router } from "./router";

const auth = vi.hoisted(() => ({ user: null as AuthUser | null }));
vi.mock("@/context/AuthContext", () => ({ useAuthContext: () => ({ user: auth.user, loading: false }) }));

// The tests check who may open which address, not what the pages show
vi.mock("@/components/layout/MainLayout", () => ({ default: () => null }));
vi.mock("@/pages/LoginPage", () => ({ default: () => null }));
vi.mock("@/pages/ChangePasswordPage", () => ({ default: () => null }));
vi.mock("@/pages/DashboardPage", () => ({ default: () => null }));
vi.mock("@/pages/EmployeesPage", () => ({ default: () => null }));
vi.mock("@/pages/AttendancePage", () => ({ default: () => null }));
vi.mock("@/pages/RosterPage", () => ({ default: () => null }));
vi.mock("@/pages/TransfersPage", () => ({ default: () => null }));
vi.mock("@/pages/SettingsPage", () => ({ default: () => null }));

describe("route access", () => {
  beforeEach(async () => {
    auth.user = null;
    await act(() => router.navigate("/login"));
  });

  it.each<[string, AuthUser | null, string, string]>([
    ["signed-out visitor goes to login", null, "/attendance", "/login"],
    ["signed-in user stays on the page", makeUser(), "/attendance", "/attendance"],
    ["user with a temporary password must change it", makeUser({ must_change_password: true }), "/attendance", "/change-password"],
    ["regular user cannot open the support workspace", makeUser(), "/support-workspace/users", "/"],
    ["temporary commander cannot manage employees", makeUser({ is_temp_commander: true }), "/employees", "/"],
    ["temporary commander cannot manage transfers", makeUser({ is_temp_commander: true }), "/transfers", "/"],
    ["admin lands in the support workspace", makeUser({ is_admin: true }), "/", "/support-workspace"],
  ])("%s", async (_name, user, from, to) => {
    auth.user = user;
    render(<AppRouter />);
    await act(() => router.navigate(from));
    await waitFor(() => expect(router.state.location.pathname).toBe(to));
  });

  it("keeps an admin who chose commander mode on the home page", async () => {
    auth.user = makeUser({ is_admin: true });
    sessionStorage.setItem("admin_mode", "commander");
    render(<AppRouter />);
    await act(() => router.navigate("/"));
    expect(router.state.location.pathname).toBe("/");
  });
});
