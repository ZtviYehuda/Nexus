import type { Employee } from "@/types/employee.types";

type Level = "department" | "section" | "team";

const LEVEL_NAME: Record<Level, string> = { department: "המחלקה", section: "המדור", team: "החוליה" };

/** Levels from the top down, for sorting a unit's commanders and staff before its members. */
export const LEVEL_ORDER: Record<Level | "none", number> = { none: 0, department: 0, section: 1, team: 2 };

/**
 * Where an employee belongs, at their own level: a department head belongs to the department and has no
 * section or team, a section head has no team. Same rule as command_unit in the backend's org_hierarchy.py.
 */
export const getUnitAssignment = (emp: Employee): { level: Level | "none"; name: string; detail: string } => {
  const department = emp.department_name?.trim();
  const section = emp.section_name?.trim();
  const team = emp.team_name?.trim();
  const position = emp.position ?? "";

  let level: Level | "none" = team ? "team" : section ? "section" : department ? "department" : "none";
  if (position.includes("מחלקה") && department) level = "department";
  else if (position.includes("מדור") && section) level = "section";

  if (level === "none") return { level, name: "כלל היחידה", detail: "" };
  if (level === "team") return { level, name: team!, detail: [section, department].filter(Boolean).join(" · ") };

  const isHead = emp.is_commander || position.includes("ראש");
  const role = isHead ? `פיקוד על כל ${LEVEL_NAME[level]}` : `מטה ${LEVEL_NAME[level]}`;
  return level === "section"
    ? { level, name: section!, detail: [role, department].filter(Boolean).join(" · ") }
    : { level, name: department!, detail: role };
};
