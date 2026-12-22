import { useEffect, useMemo } from "react";
import { User, Phone, X } from "lucide-react";
import { useEmployees } from "@/hooks/useEmployees";
import { EmployeeLink } from "@/components/common/EmployeeLink";
import { cn } from "@/lib/utils";
import { getUnitAssignment, LEVEL_ORDER } from "@/lib/unitAssignment";
import { DashboardCard, DashboardCardHeader, DashboardEmpty, DashboardLoading, dashboardStyles } from "./DashboardCard";
import { format } from "date-fns";

interface DashboardStatusTableProps {
  statusId: number | null;
  statusName: string;
  statusColor: string;
  departmentId?: string;
  sectionId?: string;
  teamId?: string;
  date?: string;
  serviceTypes?: string[];
  unitName?: string;
  onClose?: () => void;
  /** Whether a status counts as operational availability, by the user's choice in the settings */
  isAvailable: (statusName?: string | null) => boolean;
}

/** Fallback dot colors for rows that arrive without the status color from the server */
const fallbackStatusColor = (statusName: string) => {
  if (/משרד|נוכח|מהבית|שטח/.test(statusName)) return "#10b981";
  if (/חופש|חו"ל|חול$/.test(statusName)) return "#f59e0b";
  if (/מחל|חולה|בידוד/.test(statusName)) return "#f43f5e";
  if (/קורס|הכשר/.test(statusName)) return "#a855f7";
  if (/תגבור/.test(statusName)) return "#3b82f6";
  return "#94a3b8";
};

const StatusLabel = ({ name, color }: { name: string; color?: string | null }) => (
  <span className="inline-flex items-center gap-2 text-[13px] text-foreground">
    <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color || fallbackStatusColor(name) }} aria-hidden="true" />
    {name}
  </span>
);

export const DashboardStatusTable = ({
  statusId,
  statusName,
  statusColor,
  departmentId,
  sectionId,
  teamId,
  date,
  serviceTypes,
  unitName,
  onClose,
  isAvailable,
}: DashboardStatusTableProps) => {
  const { employees, fetchEmployees, loading } = useEmployees();

  const cleanDept = departmentId && departmentId !== "" && departmentId !== "all" ? departmentId : "";
  const cleanSect = sectionId && sectionId !== "" && sectionId !== "all" ? sectionId : "";
  const cleanTm = teamId && teamId !== "" && teamId !== "all" ? teamId : "";

  const isStatusFilterActive = statusId !== null && statusId !== undefined;
  const isUnitFilterActive = Boolean(cleanDept || cleanSect || cleanTm);
  const shouldRender = isStatusFilterActive || isUnitFilterActive;

  useEffect(() => {
    if (shouldRender) {
      fetchEmployees(
        undefined, // search
        cleanDept ? parseInt(cleanDept.split(",")[0]) : undefined, // deptId
        undefined, // include_inactive
        isStatusFilterActive
          ? statusId === -1
            ? "missing"
            : statusId === -2
            ? "unavailable"
            : statusId === -3
            ? "available"
            : statusId === -4
            ? "all"
            : statusId
          : undefined, // statusId
        cleanSect ? parseInt(cleanSect.split(",")[0]) : undefined, // sectionId
        cleanTm ? parseInt(cleanTm.split(",")[0]) : undefined, // teamId
        date, // date
        serviceTypes, // service_types
        undefined, // status_id_param
        undefined, // min_age
        undefined, // max_age
        statusId !== null && statusId !== undefined && statusId >= 0 ? statusName : undefined, // status_name
      );
    }
  }, [
    shouldRender,
    isStatusFilterActive,
    statusId,
    statusName,
    cleanDept,
    cleanSect,
    cleanTm,
    date,
    serviceTypes,
    fetchEmployees,
  ]);

  // Precise client-side filtering matching the active department/section/team
  const filteredEmployees = useMemo(() => {
    let list = Array.isArray(employees) ? employees : [];

    if (cleanDept) {
      const deptIds = cleanDept.split(",").map((d) => d.trim());
      list = list.filter(
        (e) =>
          deptIds.includes(String(e.department_id))
      );
    }

    if (cleanSect) {
      const sectIds = cleanSect.split(",").map((s) => s.trim());
      list = list.filter(
        (e) =>
          sectIds.includes(String(e.section_id))
      );
    }

    if (cleanTm) {
      const teamIds = cleanTm.split(",").map((t) => t.trim());
      list = list.filter(
        (e) =>
          teamIds.includes(String(e.team_id))
      );
    }

    // The list arrives with everyone's status on the day; employees who did not report are "לא דווח", like in the chart
    if (statusId === -1) list = list.filter((e) => !e.status_name);
    // Available / unavailable by the statuses the user counts as availability in the settings
    else if (statusId === -2) list = list.filter((e) => !!e.status_name && !isAvailable(e.status_name));
    else if (statusId === -3) list = list.filter((e) => isAvailable(e.status_name));
    else if (statusId !== null && statusId !== -4) list = list.filter((e) => (e.status_name || "לא דווח") === statusName);

    return list;
  }, [employees, cleanDept, cleanSect, cleanTm, statusId, statusName, isAvailable]);

  // Hierarchical Grouping:
  // 1. If Section or Team selected -> Group by Team (חוליות)
  // 2. If Department selected (without specific section) -> Group by Section (מדורים)
  // 3. If top-level -> Group by Department (מחלקות)
  const hierarchicalGroups = useMemo(() => {
    if (!shouldRender || filteredEmployees.length === 0) return [];

    const hasSectionOrTeam = Boolean(cleanSect || cleanTm);
    const hasDeptOnly = Boolean(cleanDept && !cleanSect && !cleanTm);

    const map: {
      [key: string]: {
        groupTitle: string;
        subTitle?: string;
        groupType: "team" | "section" | "department";
        employees: typeof filteredEmployees;
      };
    } = {};

    // A unit's commanders and staff come before its sections and teams
    const byLevel = filteredEmployees
      .map((emp) => ({ emp, level: getUnitAssignment(emp).level }))
      .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);

    byLevel.forEach(({ emp, level }) => {
      let key = "";
      let groupTitle = "";
      let subTitle = "";
      let groupType: "team" | "section" | "department" = "team";

      if (hasSectionOrTeam) {
        // Group by Squad (חוליה)
        const teamName = (level === "team" && emp.team_name?.trim()) || "פיקוד ומטה המדור";
        key = `team_${teamName}`;
        groupTitle = teamName;
        subTitle = emp.section_name?.trim() || "";
        groupType = "team";
      } else if (hasDeptOnly) {
        // Group by Section (מדור)
        const sectionName = (LEVEL_ORDER[level] > 0 && emp.section_name?.trim()) || "פיקוד ומטה המחלקה";
        key = `section_${sectionName}`;
        groupTitle = sectionName;
        subTitle = emp.department_name?.trim() || "";
        groupType = "section";
      } else {
        // Top-level -> Group by Department (מחלקה)
        const deptName = emp.department_name?.trim() || "כלל היחידה";
        key = `dept_${deptName}`;
        groupTitle = deptName;
        subTitle = "";
        groupType = "department";
      }

      if (!map[key]) {
        map[key] = {
          groupTitle,
          subTitle,
          groupType,
          employees: [],
        };
      }
      map[key].employees.push(emp);
    });

    return Object.values(map);
  }, [filteredEmployees, shouldRender, cleanDept, cleanSect, cleanTm]);

  const displayDateStr = useMemo(() => {
    return date ? format(new Date(date), "dd/MM/yyyy") : "";
  }, [date]);

  if (!shouldRender) return null;

  return (
    <DashboardCard className="h-auto">
      <DashboardCardHeader
        className="pb-3"
        title={
          isStatusFilterActive
            ? statusName === "חופשה חול" || statusName === 'חופשה חו"ל'
              ? "חו' חול"
              : statusName
            : "מצבת שוטרים"
        }
        titleAddon={
          isStatusFilterActive && statusId !== null && statusId >= 0 ? (
            <span className="w-2.5 h-2.5 rounded-full shrink-0 -order-1" style={{ backgroundColor: statusColor || "var(--primary)" }} aria-hidden="true" />
          ) : undefined
        }
        subtitle={`${filteredEmployees.length} שוטרים · ${unitName || "כלל היחידה"}${displayDateStr ? ` · ${displayDateStr}` : ""}`}
      >
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            title="סגירת הרשימה"
            aria-label="סגירת הרשימה"
            className={cn(dashboardStyles.iconButton, dashboardStyles.focusRing)}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </DashboardCardHeader>

        {loading && filteredEmployees.length === 0 ? (
          <DashboardLoading label="טוען מצבת שוטרים..." />
        ) : filteredEmployees.length === 0 ? (
          <DashboardEmpty icon={User} title="אין שוטרים להצגה בסינון הזה" />
        ) : (
          <div className="flex flex-col">
            {hierarchicalGroups.map((group, groupIdx) => (
              <div key={groupIdx} className="flex flex-col">
                {/* Group Banner - Section or Squad */}
                <div className="bg-muted/50 px-4 py-1.5 border-y border-border/60 flex items-baseline gap-2 min-w-0">
                  <h4 className="text-[13px] font-semibold text-foreground truncate">{group.groupTitle}</h4>
                  {group.subTitle && (
                    <span className="text-xs text-muted-foreground truncate hidden sm:inline">{group.subTitle}</span>
                  )}
                  <span className="text-xs text-muted-foreground tabular-nums shrink-0">{group.employees.length}</span>
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-right border-collapse">
                    <thead>
                      <tr className="border-b border-border/60 text-xs text-muted-foreground">
                        <th className="px-4 py-2 text-right font-normal w-[30%]">שוטר</th>
                        <th className="px-4 py-2 text-right font-normal w-[20%]">סטטוס נוכחות</th>
                        <th className="px-4 py-2 text-right font-normal w-[25%]">
                          שיוך ביחידה
                        </th>
                        <th className="px-4 py-2 text-right font-normal w-[25%]">טלפון</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {group.employees.map((emp) => {
                        const currentStatus = emp.status_name || "לא דווח";
                    const assignment = getUnitAssignment(emp);

                        return (
                          <tr
                            key={emp.id}
                            className="hover:bg-muted/40 transition-colors"
                          >
                            <td className="px-4 py-2 whitespace-nowrap">
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center text-primary font-medium text-xs shrink-0">
                                  {emp.first_name?.[0]}
                                  {emp.last_name?.[0]}
                                </div>
                                <div className="flex flex-col min-w-0">
                                  <EmployeeLink
                                    employee={emp}
                                    className="text-[13px] font-medium text-foreground hover:text-primary transition-colors text-right"
                                  />
                                  <span className="text-xs text-muted-foreground">
                                    {emp.rank || "שוטר"} • {emp.position || emp.role || "שוטר"}
                                  </span>
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-2 whitespace-nowrap">
                              <StatusLabel name={currentStatus} color={emp.status_color} />
                            </td>

                            <td className="px-4 py-2 whitespace-nowrap">
                              <div className="flex flex-col">
                                <span className="text-[13px] text-foreground">{assignment.name}</span>
                                <span className="text-xs text-muted-foreground">{assignment.detail}</span>
                              </div>
                            </td>

                            <td className="px-4 py-2 whitespace-nowrap">
                              {emp.phone_number ? (
                                <a
                                  href={`tel:${emp.phone_number}`}
                                  className="text-[13px] text-foreground hover:text-primary inline-flex items-center gap-1.5 tabular-nums"
                                  dir="ltr"
                                >
                                  <Phone className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />
                                  <span>{emp.phone_number}</span>
                                </a>
                              ) : (
                                <span className="text-xs text-muted-foreground/40">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden flex flex-col divide-y divide-border/60">
                  {group.employees.map((emp) => {
                    const currentStatus = emp.status_name || "לא דווח";
                    const assignment = getUnitAssignment(emp);

                    return (
                      <div
                        key={emp.id}
                        className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-muted/40 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center text-primary font-medium text-xs shrink-0">
                            {emp.first_name?.[0]}
                            {emp.last_name?.[0]}
                          </div>
                          <div className="flex flex-col min-w-0 flex-1">
                            <EmployeeLink
                              employee={emp}
                              className="font-medium text-sm text-foreground truncate text-right h-auto p-0 hover:no-underline"
                            />
                            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                              <StatusLabel name={currentStatus} color={emp.status_color} />
                              <span className="text-xs text-muted-foreground truncate">
                                {emp.rank || "שוטר"} · {assignment.name}
                              </span>
                            </div>
                          </div>
                        </div>

                        {emp.phone_number && (
                          <a
                            href={`tel:${emp.phone_number}`}
                            className="w-10 h-10 rounded-full bg-primary/10 text-primary flex items-center justify-center hover:bg-primary/20 transition-colors shrink-0"
                            title="חיוג"
                            aria-label={`חיוג אל ${emp.first_name} ${emp.last_name}`}
                          >
                            <Phone className="w-4 h-4" aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
    </DashboardCard>
  );
};
