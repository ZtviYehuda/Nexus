import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import apiClient from "@/config/api.client";
import { AuthProvider } from "@/context/AuthContext";
import { makeUser } from "@/test/fixtures";
import LoginPage from "./LoginPage";

vi.mock("@/context/ThemeContext", () => ({
  useTheme: () => ({ theme: "light", accentColor: "blue", setTheme: vi.fn(), toggleTheme: vi.fn() }),
}));

const post = vi.spyOn(apiClient, "post");

const loginAnswers = (answer: () => Promise<unknown>) =>
  post.mockImplementation((url) => (url === "/security/login" ? answer() : Promise.resolve({ data: {} })) as never);

const renderLogin = () =>
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<p>home page</p>} />
          <Route path="/support-workspace" element={<p>support page</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );

const submit = async (username: string, password: string) => {
  const user = userEvent.setup();
  if (username) await user.type(screen.getByLabelText("שם משתמש"), username);
  if (password) await user.type(screen.getByLabelText("סיסמה"), password);
  await user.click(document.querySelector<HTMLButtonElement>('button[type="submit"]')!);
  return user;
};

describe("LoginPage", () => {
  beforeEach(() => {
    post.mockReset();
  });

  it("asks for both fields and does not call the server when one is empty", async () => {
    renderLogin();
    await submit("commander", "");
    expect(await screen.findByText("יש למלא שם משתמש וסיסמה")).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it("stores the token and opens the home page after a good login", async () => {
    loginAnswers(async () => ({ data: { success: true, token: "tok-1", user: makeUser() } }));
    renderLogin();
    await submit("commander", "secret");
    expect(await screen.findByText("home page")).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith("/security/login", { username: "commander", password: "secret" });
    expect(localStorage.getItem("token")).toBe("tok-1");
  });

  it("shows a wrong-password message and clears the password on 401", async () => {
    loginAnswers(() => Promise.reject({ response: { status: 401, data: {} } }));
    renderLogin();
    await submit("commander", "wrong");
    expect(await screen.findByText("שם משתמש או סיסמה שגויים.")).toBeInTheDocument();
    expect(screen.getByLabelText("סיסמה")).toHaveValue("");
    expect(localStorage.getItem("token")).toBeNull();
  });

  it("does not blame the password when the server is down", async () => {
    loginAnswers(() => Promise.reject({ response: { status: 502 } }));
    renderLogin();
    await submit("commander", "secret");
    expect(await screen.findByText(/אי אפשר להתחבר לשרת המערכת כרגע/)).toBeInTheDocument();
    expect(screen.queryByText("שם משתמש או סיסמה שגויים.")).not.toBeInTheDocument();
  });

  it("lets the admin choose the support workspace", async () => {
    loginAnswers(async () => ({
      data: { success: true, token: "tok-2", user: makeUser({ username: "admin", is_admin: true }) },
    }));
    renderLogin();
    const user = await submit("admin", "secret");
    await user.click(await screen.findByText("כניסה כצוות תמיכה"));
    expect(await screen.findByText("support page")).toBeInTheDocument();
    expect(sessionStorage.getItem("admin_mode")).toBe("support");
  });
});
