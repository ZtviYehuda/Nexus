import type { AuthUser } from "@/types/auth.types";
import type { Employee } from "@/types/employee.types";

export const makeUser = (overrides: Partial<AuthUser> = {}) =>
  ({ id: 1, username: "commander", first_name: "דנה", last_name: "לוי", is_admin: false, ...overrides }) as AuthUser;

export const makeEmployee = (overrides: Partial<Employee> = {}) =>
  ({ id: 100, first_name: "אבי", last_name: "כהן", is_active: true, ...overrides }) as Employee;
