import { useRef, useState, useEffect, useMemo } from "react";
import { cn, formatUnitName } from "@/lib/utils";
import { EmployeesChart } from "@/components/dashboard/EmployeesChart";
import { BirthdayBanner } from "@/components/dashboard/BirthdayBanner";
import { BirthdaysCard } from "@/components/dashboard/BirthdaysCard";
import { DashboardFilters } from "@/components/dashboard/DashboardFilters";
import { WhatsAppReportDialog } from "@/components/dashboard/WhatsAppReportDialog";
import { DashboardStatusTable } from "@/components/dashboard/DashboardStatusTable";
import { StatsComparisonCard } from "@/components/dashboard/StatsComparisonCard";
import { AttendanceTrendCard } from "@/components/dashboard/AttendanceTrendCard";
import { useAuthContext } from "@/context/AuthContext";
import { useEmployees } from "@/hooks/useEmployees";
import { useDateContext } from "@/context/DateContext";
import { PageHeader } from "@/components/layout/PageHeader";
import { DateHeader } from "@/components/common/DateHeader";
import { LayoutDashboard } from "lucide-react";
import { format, getDaysInMonth, endOfMonth, subMonths, startOfDay, isBefore, isSameMonth } from "date-fns";
import { he } from "date-fns/locale";
import { StatCards } from "@/components/dashboard/StatCards";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { AgeDistributionChart } from "@/components/dashboard/AgeDistributionChart";
import { Button } from "@/components/ui/button";
import { ReportHub } from "@/components/dashboard/ReportHub";
import { RestorationRequestDialog } from "@/components/dashboard/RestorationRequestDialog";
import { useArchiveAccess } from "@/hooks/useArchiveAccess";
import { WhatsAppBroadcastModal } from "@/components/employees/modals/WhatsAppBroadcastModal";
import { MessageSquare, Filter, Calendar, Lock, Archive, FileText, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { GlobalEventModal } from "@/components/employees/modals/GlobalEventModal";
import { pageStyles } from "@/components/layout/PageLayout";
import { getJewishHoliday } from "@/lib/hebrewDate";
import { groupsInRange, toggleAgeGroup } from "@/lib/ageGroups";
import { statusGroupId } from "@/lib/statusGroups";
import { useAvailability, UNREPORTED_STATUS } from "@/lib/availability";

// Helper types for structure
interface Team {
  id: number;
  name: string;
  section_id: number;
}
interface Section {
  id: number;
  name: string;
  department_id: number;
  teams: Team[];
}
interface Department {
  id: number;
  name: string;
  sections: Section[];
}

export default function DashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuthContext();
  const { selectedDate, setSelectedDate } = useDateContext();
  const holiday = useMemo(() => getJewishHoliday(selectedDate), [selectedDate]);

  const [activeTutorial, setActiveTutorial] = useState<string | null>(null);

  // Auto-clear tutorial param and manage local state
  useEffect(() => {
    const tutorial = searchParams.get("tutorial");
    if (tutorial) {
      setActiveTutorial(tutorial);
      const timer = setTimeout(() => {
        const newParams = new URLSearchParams(searchParams);
        newParams.delete("tutorial");
        setSearchParams(newParams, { replace: true });
        // We keep activeTutorial for a bit longer to ensure visibility
        setTimeout(() => setActiveTutorial(null), 1000);
      }, 10000);
      return () => clearTimeout(timer);
    }
  }, [searchParams, setSearchParams]);

  // Refs for reports
  const snapshotRef = useRef<any>(null);
  const comparisonRef = useRef<any>(null);
  const comparisonTreeRef = useRef<{
    departments?: any[];
    sections?: Record<string, any[]>;
    teams?: Record<string, any[]>;
  } | null>(null);
  const {
    getStructure,
    getDashboardStats,
    getComparisonStats,
    getTrendStats,
    getStatusTypes,
    getServiceTypes,
  } = useEmployees();

  const [stats, setStats] = useState<any[]>([]);
  const [totalEmployees, setTotalEmployees] = useState(0);
  const [allStatusTypes, setAllStatusTypes] = useState<any[]>([]);
  const [selectedStatusId, setSelectedStatusId] = useState<number | null>(null);
  const [structure, setStructure] = useState<Department[]>([]);

  // Filters State (must be declared BEFORE any useEffect referencing them)
  const [selectedDeptId, setSelectedDeptId] = useState<string>("");
  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [selectedTeamId, setSelectedTeamId] = useState<string>("");
  const [selectedStatusData, setSelectedStatusData] = useState<{
    id: number;
    name: string;
    color: string;
  } | null>(null);
  // More statuses chosen together in the filter window (selectedStatusData is the first one).
  const [extraStatuses, setExtraStatuses] = useState<{ id: number; name: string; color: string }[]>([]);
  const statusParam = useMemo(() => {
    const ids = [selectedStatusData, ...extraStatuses]
      .filter((st): st is { id: number; name: string; color: string } => !!st && st.id > 0)
      .map((st) => st.id);
    return ids.length > 0 ? ids.join(",") : undefined;
  }, [selectedStatusData, extraStatuses]);
  const selectedStatusNames = useMemo(
    () => [selectedStatusData, ...extraStatuses].filter((st) => !!st && st.id > 0).map((st) => st!.name),
    [selectedStatusData, extraStatuses],
  );
  const [serviceTypes, setServiceTypes] = useState<any[]>([]);
  const [selectedServiceTypes, setSelectedServiceTypes] = useState<string[]>(
    [],
  );
  const [selectedAgeRange, setSelectedAgeRange] = useState<{
    min?: number;
    max?: number;
  }>({});

  // Filter Modal State
  const [filterOpen, setFilterOpen] = useState(false);

  // New Stats
  const [comparisonStats, setComparisonStats] = useState<any[]>([]);
  const [trendStats, setTrendStats] = useState<any[]>([]);
  const [trendLoading, setTrendLoading] = useState(true);
  const [ageDistribution, setAgeDistribution] = useState<any[]>([]);
  const [averageAge, setAverageAge] = useState(0);
  const [birthdays, setBirthdays] = useState<any[]>([]);

  const [viewMode] = useState<"daily" | "weekly" | "monthly" | "yearly">(
    "weekly",
  );

  const [trendRange, setTrendRange] = useState<number>(30);

  const comparisonRange = useMemo(() => {
    switch (viewMode) {
      case "daily":
        return 1;
      case "weekly":
        return 7;
      case "monthly":
        return 30;
      case "yearly":
        return 365;
      default:
        return 1;
    }
  }, [viewMode]);
  const [whatsAppDialogOpen, setWhatsAppDialogOpen] = useState(false);
  const [whatsappBroadcastOpen, setWhatsappBroadcastOpen] = useState(false);
  const [globalEventOpen, setGlobalEventOpen] = useState(false);
  const [reportHubOpen, setReportHubOpen] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [trendMode, setTrendMode] = useState<"rolling" | "month">("rolling");
  const [trendMonth, setTrendMonth] = useState<Date>(new Date());

  const threeMonthsAgo = useMemo(() => subMonths(startOfDay(new Date()), 3), []);
  const { isDateAllowed, getActiveGrantForDate } = useArchiveAccess();
  const isOlderThanArchive = useMemo(() => isBefore(selectedDate, threeMonthsAgo), [selectedDate, threeMonthsAgo]);
  // Locked unless the user holds a valid, unexpired grant covering this date.
  const isArchivedDate = isOlderThanArchive && !isDateAllowed(selectedDate);
  const activeArchiveGrant = isOlderThanArchive && !user?.is_admin ? getActiveGrantForDate(selectedDate) : null;

  const isOldDate = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const selected = new Date(selectedDate);
    selected.setHours(0, 0, 0, 0);
    // Only treat as old historical data if outside the current trend window
    const threshold = new Date(today);
    threshold.setDate(today.getDate() - trendRange);
    return selected < threshold;
  }, [selectedDate, trendRange]);

  // Fetch Trend Stats
  useEffect(() => {
    const fetchTrend = async () => {
      setTrendLoading(true);
      try {
        let apiDays: number;
        let apiDate: Date;

        if (trendMode === "month") {
          const today = new Date();
          if (isSameMonth(trendMonth, today)) {
            // Current month: 1st of month up to today
            apiDate = today;
            apiDays = today.getDate();
          } else {
            // Full calendar month
            apiDate = endOfMonth(trendMonth);
            apiDays = getDaysInMonth(trendMonth);
          }
        } else {
          // Rolling mode (7 or 30 days)
          apiDate = isOldDate ? selectedDate : new Date();
          apiDays = trendRange;
        }

        const formattedDate = format(apiDate, "yyyy-MM-dd");

        const trendData = await getTrendStats(apiDays, formattedDate, {
          department_id: selectedDeptId,
          section_id: selectedSectionId,
          status_id: statusParam,
          serviceTypes: selectedServiceTypes.join(","),
          min_age: selectedAgeRange.min,
          max_age: selectedAgeRange.max,
        });
        setTrendStats(trendData || []);
      } catch (err) {
        console.error("fetchTrend error", err);
        setTrendStats([]);
      } finally {
        setTrendLoading(false);
      }
    };
    fetchTrend();
  }, [
    getTrendStats,
    trendMode,
    trendMode === "month" ? format(trendMonth, "yyyy-MM") : format(selectedDate, "yyyy-MM-dd"),
    trendRange,
    selectedDeptId,
    selectedSectionId,
    selectedTeamId,
    statusParam,
    selectedServiceTypes,
    selectedAgeRange,
  ]);

  // Load filters from localStorage on mount
  useEffect(() => {
    const savedFilters = localStorage.getItem("dashboard_filters");
    if (savedFilters) {
      try {
        const filters = JSON.parse(savedFilters);
        if (filters.deptId !== undefined) {
          const val = filters.deptId;
          setSelectedDeptId(Array.isArray(val) ? (val[0] ? String(val[0]) : "") : (val ? String(val) : ""));
        }
        if (filters.sectionId !== undefined) {
          const val = filters.sectionId;
          setSelectedSectionId(Array.isArray(val) ? (val[0] ? String(val[0]) : "") : (val ? String(val) : ""));
        }
        if (filters.teamId !== undefined) {
          const val = filters.teamId;
          setSelectedTeamId(Array.isArray(val) ? (val[0] ? String(val[0]) : "") : (val ? String(val) : ""));
        }
        // Status ids used to be 1, 2, 3... per response; a saved one no longer matches any status
        const isLegacyStatus = filters.statusId > 0 && filters.statusId < 1000;
        if (filters.statusId !== undefined && !isLegacyStatus) setSelectedStatusId(filters.statusId);
        if (filters.statusData !== undefined && !isLegacyStatus) setSelectedStatusData(filters.statusData);
        if (filters.serviceTypes !== undefined) setSelectedServiceTypes(filters.serviceTypes);
        if (filters.ageRange !== undefined) setSelectedAgeRange(filters.ageRange);
      } catch (e) {
        console.error("Failed to parse saved filters", e);
      }
    }
    setIsInitialized(true);
  }, []);

  // Save filters to localStorage when they change
  useEffect(() => {
    if (!isInitialized) return; // Wait until loaded
    if (user?.is_impersonated) return; // Don't save filters when impersonating

    const filters = {
      deptId: selectedDeptId,
      sectionId: selectedSectionId,
      teamId: selectedTeamId,
      statusId: selectedStatusId,
      statusData: selectedStatusData && selectedStatusData.id > 0 ? selectedStatusData : null,
      serviceTypes: selectedServiceTypes,
      ageRange: selectedAgeRange,
    };
    localStorage.setItem("dashboard_filters", JSON.stringify(filters));
  }, [
    isInitialized,
    selectedDeptId,
    selectedSectionId,
    selectedTeamId,
    selectedStatusId,
    selectedStatusData,
    selectedServiceTypes,
    selectedAgeRange,
    user?.is_impersonated,
  ]);

  // Determine if user has top-level organizational command access (admin or unassigned top level commander)
  const isTopLevelCommander = useMemo(() => {
    if (!user) return true;
    if (user.is_admin) return true;
    if (
      user.commands_team_id ||
      user.assigned_team_id ||
      user.commands_section_id ||
      user.assigned_section_id ||
      user.commands_department_id ||
      user.assigned_department_id
    ) {
      return false;
    }
    return !!user.is_commander;
  }, [user]);

  // Initialize filters based on user permissions (only if no saved filters AND initialized)
  useEffect(() => {
    if (!isInitialized) return;
    const savedFilters = localStorage.getItem("dashboard_filters");

    // Check if saved filters are effectively empty
    const hasSavedData =
      savedFilters &&
      (() => {
        try {
          const f = JSON.parse(savedFilters);
          const hasDept = Array.isArray(f.deptId) ? f.deptId.length > 0 : !!f.deptId;
          const hasSect = Array.isArray(f.sectionId) ? f.sectionId.length > 0 : !!f.sectionId;
          const hasTeam = Array.isArray(f.teamId) ? f.teamId.length > 0 : !!f.teamId;
          return (
            hasDept ||
            hasSect ||
            hasTeam ||
            (f.statusData && f.statusData.id > 0) ||
            (f.serviceTypes && f.serviceTypes.length > 0)
          );
        } catch (e) {
          return false;
        }
      })();

    if (hasSavedData && isTopLevelCommander) return;

    if (!isTopLevelCommander && user) {
      if (user.commands_team_id || user.assigned_team_id) {
        if (user.assigned_department_id)
          setSelectedDeptId(user.assigned_department_id.toString());
        if (user.assigned_section_id)
          setSelectedSectionId(user.assigned_section_id.toString());
        setSelectedTeamId(String(user.commands_team_id || user.assigned_team_id));
      } else if (user.commands_section_id || user.assigned_section_id) {
        if (user.assigned_department_id)
          setSelectedDeptId(user.assigned_department_id.toString());
        setSelectedSectionId(String(user.commands_section_id || user.assigned_section_id));
        setSelectedTeamId("");
      } else if (user.commands_department_id || user.assigned_department_id) {
        setSelectedDeptId(String(user.commands_department_id || user.assigned_department_id));
        setSelectedSectionId("");
        setSelectedTeamId("");
      }
    } else {
      setSelectedDeptId("");
      setSelectedSectionId("");
      setSelectedTeamId("");
    }
  }, [user, isInitialized, isTopLevelCommander]);

  // Fetch Structure  // Initial Load
  useEffect(() => {
    const init = async () => {
      try {
        const [struct, stTypes, svTypes] = await Promise.all([
          getStructure(),
          getStatusTypes(),
          getServiceTypes(),
        ]);
        setStructure(struct);
        setAllStatusTypes(stTypes);
        setServiceTypes(svTypes);
      } catch (error) {
        console.error("DashboardPage init error", error);
      } finally {
        setIsInitialized(true);
      }
    };
    init();
  }, [getStructure, getStatusTypes, getServiceTypes]);

  const [comparisonLoading, setComparisonLoading] = useState(false);

  // Fetch Comparison Stats without triggering full page layout shifts
  useEffect(() => {
    const fetchComparison = async () => {
      if (!comparisonStats || comparisonStats.length === 0) {
        setComparisonLoading(true);
      }
      const formattedDate = format(selectedDate, "yyyy-MM-dd");
      
      const compData = await getComparisonStats(
        formattedDate,
        comparisonRange,
        {
          department_id: selectedDeptId,
          section_id: selectedSectionId,
          team_id: selectedTeamId,
          status_id: statusParam,
          serviceTypes: selectedServiceTypes.join(","),
          min_age: selectedAgeRange.min,
          max_age: selectedAgeRange.max,
        },
      );

      if ((compData as any)?.all_levels) {
        comparisonTreeRef.current = (compData as any).all_levels;
      }

      setComparisonStats(compData);
      setComparisonLoading(false);
    };
    fetchComparison();
  }, [
    getComparisonStats,
    format(selectedDate, "yyyy-MM-dd"),
    comparisonRange,
    selectedDeptId,
    selectedSectionId,
    selectedTeamId,
    statusParam,
    selectedServiceTypes,
    selectedAgeRange,
  ]);

  


  // Fetch birthdays and unverified count - ALWAYS get full breakdown for the selected group
  useEffect(() => {
    const fetchStatsData = async () => {
      try {
        const data = await getDashboardStats({
          department_id: selectedDeptId,
          section_id: selectedSectionId,
          team_id: selectedTeamId,
          date: format(selectedDate, "yyyy-MM-dd"),
          serviceTypes: selectedServiceTypes.join(","),
          min_age: selectedAgeRange.min,
          max_age: selectedAgeRange.max,
          // No status filter here: the chart shows the whole unit and highlights the selected status
        });

        if (data) {
          const statsArr = Array.isArray(data.stats)
            ? data.stats
            : Array.isArray(data.status_distribution)
            ? data.status_distribution
            : [];
          setStats(statsArr);
          const totalVal = typeof data.total === "number" && data.total > 0
            ? data.total
            : statsArr.reduce((acc: number, curr: any) => acc + (curr?.count || 0), 0);
          setTotalEmployees(totalVal);
          const rawAgeDist = data.age_distribution;
          const parsedAgeDist = Array.isArray(rawAgeDist)
            ? rawAgeDist
            : rawAgeDist && typeof rawAgeDist === "object"
            ? Object.entries(rawAgeDist).map(([range, count]) => ({
                range: String(range),
                count: typeof count === "number" ? count : Number(count) || 0,
              }))
            : [];
          setAgeDistribution(parsedAgeDist);
          setAverageAge(data.average_age || 0);
          if (Array.isArray(data.birthdays)) {
            setBirthdays(data.birthdays);
          }
        }
      } catch (error) {
        console.error("DashboardPage fetchStatsData error", error);
      }
    };

    fetchStatsData();
  }, [
    selectedDeptId,
    selectedSectionId,
    selectedTeamId,
    selectedServiceTypes,
    selectedAgeRange,
    getDashboardStats,
    selectedDate,
  ]);

  const { isAvailable } = useAvailability();

  // The summary cards narrow the status chart: available (by the user's choice in the settings),
  // unavailable (reported, not available) or not reported. A single status keeps the whole unit.
  const chartStats = useMemo(() => {
    const isUnreported = (s: { status_name?: string }) => !s.status_name || s.status_name === UNREPORTED_STATUS;
    if (selectedStatusId === -3) return stats.filter((s) => isAvailable(s.status_name));
    if (selectedStatusId === -2) return stats.filter((s) => !isUnreported(s) && !isAvailable(s.status_name));
    if (selectedStatusId === -1) return stats.filter(isUnreported);
    return stats;
  }, [stats, selectedStatusId, isAvailable]);
  const chartTotal =
    selectedStatusId === -1 || selectedStatusId === -2 || selectedStatusId === -3
      ? chartStats.reduce((acc, s) => acc + (s.count || 0), 0)
      : totalEmployees;

  const handleFilterChange = (
    type:
      | "department"
      | "section"
      | "team"
      | "status"
      | "serviceType"
      | "ageRange"
      | "reset",
    value?: any,
  ) => {
    if (type === "reset") {
      localStorage.removeItem("dashboard_filters");
      if (isTopLevelCommander) {
        setSelectedDeptId("");
        setSelectedSectionId("");
        setSelectedTeamId("");
      } else if (user?.commands_team_id || user?.assigned_team_id) {
        if (user?.assigned_department_id) setSelectedDeptId(user.assigned_department_id.toString());
        if (user?.assigned_section_id) setSelectedSectionId(user.assigned_section_id.toString());
        setSelectedTeamId(String(user.commands_team_id || user.assigned_team_id));
      } else if (user?.commands_section_id || user?.assigned_section_id) {
        if (user?.assigned_department_id) {
          setSelectedDeptId(user.assigned_department_id.toString());
        }
        setSelectedSectionId(String(user.commands_section_id || user.assigned_section_id));
        setSelectedTeamId("");
      } else if (user?.commands_department_id || user?.assigned_department_id) {
        setSelectedDeptId(String(user.commands_department_id || user.assigned_department_id));
        setSelectedSectionId("");
        setSelectedTeamId("");
      } else {
        setSelectedDeptId("");
        setSelectedSectionId("");
        setSelectedTeamId("");
      }
      setSelectedStatusData(null);
      setSelectedStatusId(null);
      setSelectedServiceTypes([]);
      setSelectedAgeRange({});
      setFilterOpen(false);

      if (comparisonTreeRef.current?.departments) {
        setComparisonStats(comparisonTreeRef.current.departments);
      }
      return;
    }

    if (type === "ageRange") {
      const [min, max] = String(value ?? "").split("-").map(Number);
      setSelectedAgeRange(min && max ? { min, max } : {});
    }

    if (type === "serviceType") {
      setSelectedServiceTypes(value || []);
    } else if (type === "department") {
      const deptIds = Array.isArray(value)
        ? value.map(String).filter(Boolean)
        : (value !== undefined && value !== null && value !== "" && value !== "all" ? [String(value)] : []);
      const deptId = deptIds.join(",");
      setSelectedDeptId(deptId);
      setSelectedSectionId("");
      setSelectedTeamId("");

      if (comparisonTreeRef.current) {
        if (deptIds.length === 1 && comparisonTreeRef.current.sections?.[deptIds[0]]) {
          setComparisonStats(comparisonTreeRef.current.sections[deptIds[0]]);
        } else if (comparisonTreeRef.current.departments) {
          setComparisonStats(comparisonTreeRef.current.departments);
        }
      }
    } else if (type === "section") {
      const sectIds = Array.isArray(value)
        ? value.map(String).filter(Boolean)
        : (value !== undefined && value !== null && value !== "" && value !== "all" ? [String(value)] : []);
      const sectId = sectIds.join(",");
      setSelectedSectionId(sectId);
      setSelectedTeamId("");

      if (comparisonTreeRef.current) {
        if (sectIds.length === 1 && comparisonTreeRef.current.teams?.[sectIds[0]]) {
          setComparisonStats(comparisonTreeRef.current.teams[sectIds[0]]);
        } else if (comparisonTreeRef.current.sections && selectedDeptId) {
          const firstDept = selectedDeptId.split(",")[0];
          setComparisonStats(comparisonTreeRef.current.sections[firstDept] || []);
        }
      }
    } else if (type === "team") {
      const teamIds = Array.isArray(value)
        ? value.map(String).filter(Boolean)
        : (value !== undefined && value !== null && value !== "" && value !== "all" ? [String(value)] : []);
      const teamId = teamIds.join(",");
      setSelectedTeamId(teamId);
    } else if (type === "status" && Array.isArray(value)) {
      // From the filter window: ids of status types. The data is grouped by status name, so the
      // chosen type is turned into the id of its group.
      const chosen = value
        .map((v) => allStatusTypes.find((s) => String(s.id) === String(v)))
        .filter((st): st is NonNullable<typeof st> => !!st)
        .map((statusType) => {
          const group = stats.find((s) => s.status_name === statusType.name);
          const groupId = group?.status_id ?? statusGroupId(statusType.name);
          return { id: groupId, name: statusType.name, color: statusType.color || group?.color || "#94a3b8" };
        });
      if (chosen.length === 0) {
        setSelectedStatusId(null);
        setSelectedStatusData(null);
        setExtraStatuses([]);
        return;
      }
      setSelectedStatusId(chosen[0].id);
      setSelectedStatusData(chosen[0]);
      setExtraStatuses(chosen.slice(1));
    } else if (type === "status") {
      setExtraStatuses([]);
      // If clicking the same status, deselect it
      if (selectedStatusId === (value ? parseInt(value) : null)) {
        setSelectedStatusId(null);
        setSelectedStatusData(null);
        return;
      }

      // Check for special stats-grid status buttons
      const specialStatuses = [
        { id: -1, name: "לא דווח", color: "#f43f5e" },
        { id: -2, name: "לא זמינים", color: "#f59e0b" },
        { id: -3, name: "זמינות מבצעית", color: "#10b981" },
        { id: -4, name: "סה\"כ שוטרים", color: "#6366f1" },
      ];

      const special = specialStatuses.find(s => s.id.toString() === value?.toString());
      if (special) {
        setSelectedStatusData({
          id: special.id,
          name: special.name,
          color: special.color,
        });
        setSelectedStatusId(special.id);
        return;
      }

      // Look up status in both active stats and all possible types
      const statusType = allStatusTypes.find((s: any) => s.id.toString() === value?.toString());
      const activeStatus = stats.find(
        (s: any) => s.status_id?.toString() === value?.toString(),
      );

      if (statusType) {
        setSelectedStatusData({
          id: statusType.id,
          name: statusType.name,
          color: statusType.color || activeStatus?.color || "#94a3b8",
        });
        setSelectedStatusId(statusType.id);
      } else if (activeStatus) {
        setSelectedStatusData({
          id: activeStatus.status_id,
          name: activeStatus.status_name,
          color: activeStatus.color,
        });
        setSelectedStatusId(activeStatus.status_id);
      } else {
        setSelectedStatusData(null);
        setSelectedStatusId(null);
      }
    }
  };

  // Normalize string IDs
  const cleanDeptId = typeof selectedDeptId === "string" ? selectedDeptId : (Array.isArray(selectedDeptId) && selectedDeptId[0] !== undefined && selectedDeptId[0] !== null ? String(selectedDeptId[0]) : "");
  const cleanSectionId = typeof selectedSectionId === "string" ? selectedSectionId : (Array.isArray(selectedSectionId) && selectedSectionId[0] !== undefined && selectedSectionId[0] !== null ? String(selectedSectionId[0]) : "");
  const cleanTeamId = typeof selectedTeamId === "string" ? selectedTeamId : (Array.isArray(selectedTeamId) && selectedTeamId[0] !== undefined && selectedTeamId[0] !== null ? String(selectedTeamId[0]) : "");

  const canGoBack = useMemo(() => {
    if (isTopLevelCommander) {
      return !!cleanTeamId || !!cleanSectionId || !!cleanDeptId;
    }
    
    if (user?.commands_department_id) {
      return !!cleanTeamId || !!cleanSectionId;
    }
    
    if (user?.commands_section_id) {
      return !!cleanTeamId;
    }

    return false;
  }, [cleanTeamId, cleanSectionId, cleanDeptId, isTopLevelCommander, user]);

  const handleGoBack = () => {
    if (cleanTeamId) {
      handleFilterChange("team", "");
    } else if (cleanSectionId && (isTopLevelCommander || user?.commands_department_id)) {
      handleFilterChange("section", "");
    } else if (cleanDeptId && isTopLevelCommander) {
      handleFilterChange("department", "");
    }
  };

  const safeStructure = Array.isArray(structure) ? structure : [];

  const allDepartments = useMemo(() => safeStructure, [safeStructure]);

  const allSections = useMemo(() => {
    return safeStructure.flatMap((d) =>
      (d.sections || []).map((s) => ({
        ...s,
        departmentId: d.id,
        departmentName: d.name,
      }))
    );
  }, [safeStructure]);

  const allTeams = useMemo(() => {
    return safeStructure.flatMap((d) =>
      (d.sections || []).flatMap((s) =>
        (s.teams || []).map((t) => ({
          ...t,
          sectionId: s.id,
          sectionName: s.name,
          departmentId: d.id,
          departmentName: d.name,
        }))
      )
    );
  }, [safeStructure]);

  const currentTeam = useMemo(() => {
    if (!cleanTeamId) return null;
    return allTeams.find((t) => String(t.id) === cleanTeamId) || null;
  }, [allTeams, cleanTeamId]);

  const currentSection = useMemo(() => {
    if (cleanSectionId) {
      const found = allSections.find((s) => String(s.id) === cleanSectionId);
      if (found) return found;
    }
    if (currentTeam?.sectionId) {
      return allSections.find((s) => s.id === currentTeam.sectionId) || null;
    }
    return null;
  }, [allSections, cleanSectionId, currentTeam]);

  const currentDept = useMemo(() => {
    if (cleanDeptId) {
      const found = allDepartments.find((d) => String(d.id) === cleanDeptId);
      if (found) return found;
    }
    if (currentSection?.departmentId) {
      return allDepartments.find((d) => d.id === currentSection.departmentId) || null;
    }
    if (currentTeam?.departmentId) {
      return allDepartments.find((d) => d.id === currentTeam.departmentId) || null;
    }
    return null;
  }, [allDepartments, cleanDeptId, currentSection, currentTeam]);

  const unitName = useMemo(() => {
    // If specific team filter active
    if (cleanTeamId) {
      const ids = cleanTeamId.split(",");
      if (ids.length > 1) {
        return `${ids.length} חוליות`;
      }
      return currentTeam ? formatUnitName("team", currentTeam.name) : `חוליה ${cleanTeamId}`;
    }

    // If user is a Team Commander / assigned only to a team
    if (user?.commands_team_id || (!user?.is_admin && !user?.commands_section_id && !user?.commands_department_id && user?.assigned_team_id)) {
      const teamId = user?.commands_team_id || user?.assigned_team_id;
      const userTeam = allTeams.find((t) => String(t.id) === String(teamId));
      return userTeam ? formatUnitName("team", userTeam.name) : "כלל החוליה";
    }

    // If specific section filter active
    if (cleanSectionId) {
      const ids = cleanSectionId.split(",");
      if (ids.length > 1) {
        return `${ids.length} מדורים`;
      }
      return currentSection ? formatUnitName("section", currentSection.name) : `מדור ${cleanSectionId}`;
    }

    // If user is a Section Commander
    if (user?.commands_section_id || (!user?.is_admin && !user?.commands_department_id && user?.assigned_section_id)) {
      const sectId = user?.commands_section_id || user?.assigned_section_id;
      const userSection = allSections.find((s) => String(s.id) === String(sectId));
      return userSection ? formatUnitName("section", userSection.name) : "כלל המדור";
    }

    // If specific department filter active
    if (cleanDeptId) {
      const ids = cleanDeptId.split(",");
      if (ids.length > 1) {
        return `${ids.length} מחלקות`;
      }
      return currentDept ? formatUnitName("department", currentDept.name) : `מחלקה ${cleanDeptId}`;
    }

    // If user is a Department Commander
    if (user?.commands_department_id || (!user?.is_admin && user?.assigned_department_id)) {
      const deptId = user?.commands_department_id || user?.assigned_department_id;
      const userDept = allDepartments.find((d) => String(d.id) === String(deptId));
      return userDept ? formatUnitName("department", userDept.name) : "כלל המחלקה";
    }

    return "כלל היחידה";
  }, [
    cleanTeamId,
    cleanSectionId,
    cleanDeptId,
    currentTeam,
    currentSection,
    currentDept,
    allTeams,
    allSections,
    allDepartments,
    user,
  ]);

  const activeFilterInfo = useMemo(() => {
    const filters = [
      !!selectedStatusData,
      selectedServiceTypes.length > 0,
      !!selectedAgeRange.min || !!selectedAgeRange.max,
    ];

    if (user?.is_admin) {
      filters.push(!!cleanDeptId, !!cleanSectionId, !!cleanTeamId);
    } else if (user?.commands_department_id) {
      filters.push(!!cleanSectionId, !!cleanTeamId);
    } else if (user?.commands_section_id) {
      filters.push(!!cleanTeamId);
    } else if (user?.commands_team_id) {
      // Team commander base view has no additional org filters
    } else if (user?.assigned_team_id) {
      // Team member base view has no additional org filters
    } else if (user?.assigned_section_id) {
      filters.push(!!cleanTeamId);
    } else if (user?.assigned_department_id) {
      filters.push(!!cleanSectionId, !!cleanTeamId);
    } else {
      filters.push(!!cleanDeptId, !!cleanSectionId, !!cleanTeamId);
    }

    return {
      hasActive: filters.some(Boolean),
      count: filters.filter(Boolean).length
    };
  }, [
    cleanDeptId,
    cleanSectionId,
    cleanTeamId,
    selectedStatusData,
    selectedServiceTypes,
    selectedAgeRange,
    user
  ]);

  const activeFilters = useMemo(() => {
    const list: { id: string; label: string; onRemove: () => void }[] = [];

    // Org filters. A commander's own unit is their whole view, not a filter.
    const homeTeamId = !user?.is_admin ? String(user?.commands_team_id || user?.assigned_team_id || "") : "";
    const homeSectionId = !user?.is_admin && !user?.commands_team_id ? String(user?.commands_section_id || user?.assigned_section_id || "") : "";
    if (cleanTeamId && cleanTeamId === homeTeamId) {
      // own team: no chip
    } else if (cleanTeamId) {
      const ids = cleanTeamId.split(",");
      const label = ids.length > 1 ? `${ids.length} חוליות` : currentTeam ? formatUnitName("team", currentTeam.name) : `חוליה ${cleanTeamId}`;
      list.push({
        id: "team",
        label,
        onRemove: () => handleFilterChange("team", ""),
      });
    } else if (cleanSectionId && cleanSectionId !== homeSectionId) {
      const ids = cleanSectionId.split(",");
      const label = ids.length > 1 ? `${ids.length} מדורים` : currentSection ? formatUnitName("section", currentSection.name) : `מדור ${cleanSectionId}`;
      list.push({
        id: "section",
        label,
        onRemove: () => handleFilterChange("section", ""),
      });
    } else if (cleanDeptId && user?.is_admin) {
      const ids = cleanDeptId.split(",");
      const label = ids.length > 1 ? `${ids.length} מחלקות` : currentDept ? formatUnitName("department", currentDept.name) : `מחלקה ${cleanDeptId}`;
      list.push({
        id: "department",
        label,
        onRemove: () => handleFilterChange("department", ""),
      });
    }

    // Status filter: one chip per chosen status
    if (selectedStatusData) {
      list.push({
        id: "status",
        label: selectedStatusData.name,
        onRemove: () => {
          if (extraStatuses.length > 0) {
            // Promote the next chosen status
            const [next, ...rest] = extraStatuses;
            setSelectedStatusId(next.id);
            setSelectedStatusData(next);
            setExtraStatuses(rest);
            return;
          }
          setSelectedStatusId(null);
          setSelectedStatusData(null);
          handleFilterChange("status", null);
        },
      });
    }
    extraStatuses.forEach((st) => {
      list.push({
        id: `status-${st.id}`,
        label: st.name,
        onRemove: () => setExtraStatuses((prev) => prev.filter((x) => x.id !== st.id)),
      });
    });

    // Service types
    if (selectedServiceTypes.length > 0) {
      selectedServiceTypes.forEach((type) => {
        list.push({
          id: `service-${type}`,
          label: type,
          onRemove: () => {
            const next = selectedServiceTypes.filter((t) => t !== type);
            setSelectedServiceTypes(next);
            handleFilterChange("serviceType", next);
          },
        });
      });
    }

    // Age range
    if (selectedAgeRange.min || selectedAgeRange.max) {
      const ageText = selectedAgeRange.max
        ? `גילאי ${selectedAgeRange.min}-${selectedAgeRange.max}`
        : `גילאי ${selectedAgeRange.min}+`;
      list.push({
        id: "age",
        label: ageText,
        onRemove: () => {
          setSelectedAgeRange({});
          handleFilterChange("ageRange", "all");
        },
      });
    }

    return list;
  }, [
    cleanTeamId,
    cleanSectionId,
    cleanDeptId,
    currentTeam,
    currentSection,
    currentDept,
    user,
    selectedStatusData,
    extraStatuses,
    selectedServiceTypes,
    selectedAgeRange,
    handleFilterChange,
  ]);

  const activeFilterTags = useMemo(() => activeFilters.map((f) => f.label), [activeFilters]);

  const handleStatusClick = (
    statusId: number,
    statusName: string,
    statusColor: string,
  ) => {
    setExtraStatuses([]);
    // Toggle behavior: clicking the same status (or passing none) clears the selection.
    if (statusId == null || selectedStatusId === statusId) {
      setSelectedStatusId(null);
      setSelectedStatusData(null);
    } else {
      setSelectedStatusId(statusId);
      setSelectedStatusData({
        id: statusId,
        name: statusName,
        color: statusColor,
      });
    }
  };

  const memoizedFilters = useMemo(() => ({
    department_id: selectedDeptId,
    section_id: selectedSectionId,
    team_id: selectedTeamId,
    serviceTypes: selectedServiceTypes,
    unitName: unitName,
    status_id: extraStatuses.length > 0 ? statusParam : selectedStatusId?.toString()
  }), [selectedDeptId, selectedSectionId, selectedTeamId, selectedServiceTypes, unitName, selectedStatusId, extraStatuses.length, statusParam]);

  const commandsAll = !!user?.is_admin || !!user?.is_division_commander;
  const canSelectDept = commandsAll;
  const canSelectSection = commandsAll || !!user?.commands_department_id;
  const canSelectTeam =
    commandsAll ||
    !!user?.commands_department_id ||
    !!user?.commands_section_id;

  const quickActions = [
    { id: "report-hub", label: "מרכז דוחות", hint: "ייצוא דוחות נוכחות ונתונים", icon: FileText, onClick: () => setReportHubOpen(true) },
    { id: "event", label: "אירוע יחידה", hint: "קביעת יום מחלקה, מדור או חוליה", icon: Calendar, onClick: () => setGlobalEventOpen(true) },
    { id: "broadcast", label: "רשימת תפוצה", hint: "שליחת הודעת וואטסאפ מרוכזת", icon: MessageSquare, onClick: () => setWhatsappBroadcastOpen(true) },
  ];

  return (
    <div
      className="w-full relative lg:pb-2"
      dir="rtl"
    >
      <div className="relative z-10 space-y-4 max-w-full mx-auto">

        {/* Mobile Top Bar: Context on Right, DateHeader on Left */}
        <div className="flex sm:hidden items-center justify-between gap-2 w-full min-h-8">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[13px] font-medium text-foreground truncate">
              {activeFilters.length > 0
                ? activeFilters.map((f) => f.label).join(", ")
                : unitName || "תמונת מצב יומית"}
            </span>
            {holiday && (
              <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[10px] font-black border border-amber-500/20 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                {holiday}
              </span>
            )}
          </div>
          <div className="shrink-0">
            <DateHeader className="-ml-2.5" />
          </div>
        </div>

        {/* Section Header: Context on Right, Quick Actions & Filter on Left */}
        <div className="hidden sm:flex items-center justify-between gap-3 w-full min-h-8">
          {/* Right side (RTL): Section Identity & Scope */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <h2 className="text-[15px] font-semibold text-foreground shrink-0">
              תמונת מצב יומית
            </h2>
            <div className="h-4 w-px bg-border/60 shrink-0" />

            {activeFilters.length > 0 ? (
              <div className="flex items-center gap-1.5 flex-wrap">
                {activeFilters.map((filter) => (
                  <span
                    key={filter.id}
                    className="inline-flex items-center gap-1 h-6 pr-2 pl-1 rounded-md bg-primary/10 text-primary text-xs font-medium"
                  >
                    <span>{filter.label}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        filter.onRemove();
                      }}
                      className="w-5 h-5 rounded-md hover:bg-primary/20 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                      title={`הסר סינון ${filter.label}`}
                      aria-label={`הסר סינון ${filter.label}`}
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}

                {activeFilters.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleFilterChange("reset")}
                    className="text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer mr-1"
                  >
                    נקה הכל
                  </button>
                )}
              </div>
            ) : (
              <span className="text-[13px] text-muted-foreground">
                {unitName || "כלל היחידה"}
              </span>
            )}
          </div>

          {/* Left side (RTL): Quick Actions & Filter */}
          <div className="flex items-center gap-2 shrink-0">
            {quickActions.map(({ id, label, hint, icon: Icon, onClick }) => (
              <Button
                key={id}
                id={`dashboard-${id}-button`}
                variant="outline"
                onClick={onClick}
                title={hint}
                aria-label={label}
                className={cn(pageStyles.button, activeTutorial === id && "tutorial-highlight")}
              >
                <Icon className={cn(pageStyles.buttonIcon, "text-primary")} aria-hidden="true" />
                {/* Between phone and desktop widths only the icon fits next to the filter chips */}
                <span className="hidden lg:inline">{label}</span>
              </Button>
            ))}
            <div className="h-5 w-px bg-border/60 shrink-0" aria-hidden="true" />

            {/* Filter Trigger */}
            <div id="dashboard-filter-btn">
              <DashboardFilters
                structure={structure}
                statuses={allStatusTypes.map((s: any) => ({ status_id: s.id, status_name: s.name, color: s.color }))}
                allStatusTypes={allStatusTypes}
                selectedDeptId={selectedDeptId}
                selectedSectionId={selectedSectionId}
                selectedTeamId={selectedTeamId}
                selectedStatuses={selectedStatusNames}
                serviceTypes={serviceTypes}
                selectedServiceTypes={selectedServiceTypes}
                selectedAgeRange={selectedAgeRange}
                onFilterChange={handleFilterChange}
                canSelectDept={canSelectDept}
                canSelectSection={canSelectSection}
                canSelectTeam={canSelectTeam}
                hasActiveFiltersExternal={activeFilterInfo.hasActive}
                activeFilterCountExternal={activeFilterInfo.count}
                user={user}
              />
            </div>

            {/* Controlled ReportHub Dialog */}
            <ReportHub
              open={reportHubOpen}
              onOpenChange={setReportHubOpen}
              hideTrigger={true}
              onShareBirthdays={() => setWhatsAppDialogOpen(true)}
              filters={memoizedFilters}
              initialDate={selectedDate}
            />
          </div>
        </div>

        {/* Mobile Quick Actions Bar — Modern Elevated App Bar */}
        <div className="grid grid-cols-4 gap-2 sm:hidden">
          <Button
            id="mobile-filter-trigger"
            variant="outline"
            onClick={() => setFilterOpen(true)}
            className="h-10 min-w-0 gap-1.5 px-1 bg-card border-border/60 text-foreground hover:bg-accent/50"
          >
            <Filter className="w-4 h-4 text-primary shrink-0" />
            <span>סינון</span>
          </Button>

          <ReportHub
            id="report-hub-card-mobile"
            onShareBirthdays={() => setWhatsAppDialogOpen(true)}
            filters={memoizedFilters}
            initialDate={selectedDate}
            className="h-10 min-w-0 gap-1.5 px-1 rounded-xl bg-card border-border/60 text-foreground hover:bg-accent/50 text-xs font-medium shadow-none"
          />

          <Button
            id="mobile-event-button"
            variant="outline"
            onClick={() => setGlobalEventOpen(true)}
            className={cn(
              "h-10 min-w-0 gap-1.5 px-1 bg-card border-border/60 text-foreground hover:bg-accent/50",
              activeTutorial === "event" && "tutorial-highlight"
            )}
          >
            <Calendar className="w-4 h-4 text-primary shrink-0" />
            <span>אירוע</span>
          </Button>

          <Button
            id="mobile-broadcast-button"
            variant="outline"
            onClick={() => setWhatsappBroadcastOpen(true)}
            className={cn(
              "h-10 min-w-0 gap-1.5 px-1 bg-card border-border/60 text-foreground hover:bg-accent/50",
              activeTutorial === "broadcast" && "tutorial-highlight"
            )}
          >
            <MessageSquare className="w-4 h-4 text-primary shrink-0" />
            <span>תפוצה</span>
          </Button>
        </div>


        <div className="space-y-4 relative">

          {/* Archive Lock Banner - shown when navigating to date older than 3 months */}
          {isArchivedDate && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 dark:bg-amber-500/15 p-5 sm:p-7 text-center space-y-3.5 shadow-sm backdrop-blur-md animate-in fade-in duration-300">
              <div className="w-12 h-12 mx-auto bg-amber-500/20 text-amber-600 dark:text-amber-400 rounded-full flex items-center justify-center">
                <Lock className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-base sm:text-lg font-bold text-foreground">
                  נתוני ארכיון חסומים (מעל 3 חודשים)
                </h3>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                  הנתונים לתאריך <span className="font-bold text-foreground">{format(selectedDate, "dd/MM/yyyy")}</span> הועברו לארכיון המערכת.
                  המערכת מציגה נתונים שוטפים עד 3 חודשים אחורה. לצפייה בנתונים היסטוריים יש להגיש בקשת שחזור לצוות התמיכה.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                <Button
                  onClick={() => setRestoreDialogOpen(true)}
                  className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90 h-10 px-4"
                >
                  <Archive className="w-4 h-4" />
                  הגש בקשת שחזור מהארכיון
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setSelectedDate(new Date())}
                  className="h-10 px-4"
                >
                  חזרה להיום
                </Button>
              </div>
            </div>
          )}

          {activeArchiveGrant && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-foreground flex items-center gap-2">
              <Archive className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                צפייה בנתוני ארכיון אושרה
                {activeArchiveGrant.expires_at && activeArchiveGrant.duration !== "permanent"
                  ? ` עד ${format(new Date(activeArchiveGrant.expires_at), "dd/MM/yyyy HH:mm")}`
                  : " לצמיתות"}
              </span>
            </div>
          )}

          {!isArchivedDate && (<>
          {/* Headline numbers */}
          <StatCards 
            stats={stats} 
            totalEmployees={totalEmployees} 
            selectedStatusId={selectedStatusId}
            isAvailable={isAvailable}
            onCardSelect={(statusId) => {
              if (statusId === null) {
                setSelectedStatusId(null);
                setSelectedStatusData(null);
              } else {
                handleFilterChange("status", statusId.toString());
              }
            }}
          />

          {/* Birthday Banner — appears above charts only when there are real birthdays this week */}
          <BirthdayBanner
            birthdays={birthdays}
            selectedDate={selectedDate}
            className="sm:hidden"
          />

          {/* Desktop: trend (2/3) + statuses (1/3), then three equal cards. Tablet: two columns. */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 items-stretch lg:auto-rows-[minmax(max(250px,28vh),auto)]">
            {/* Attendance trend */}
            <div className="min-w-0 md:col-span-2 order-2 md:order-1">
              <AttendanceTrendCard 
                data={trendStats}
                loading={trendLoading}
                range={trendRange}
                unitName={unitName}
                filterTags={activeFilterTags}
                selectedDate={selectedDate}
                onDateSelect={setSelectedDate}
                onRangeChange={setTrendRange}
                trendMode={trendMode}
                onTrendModeChange={setTrendMode}
                selectedMonth={trendMonth}
                onMonthSelect={setTrendMonth}
                onRequestRestore={(date) => {
                  setSelectedDate(date);
                  setRestoreDialogOpen(true);
                }}
                totalEmployees={totalEmployees}
              />
            </div>

            {/* Age distribution */}
            <div className="min-w-0 order-4 md:order-4">
              <AgeDistributionChart
                data={ageDistribution}
                averageAge={averageAge}
                totalEmployees={selectedStatusId !== null && Array.isArray(ageDistribution) ? ageDistribution.reduce((acc, curr) => acc + (curr?.count || 0), 0) : totalEmployees}
                filterTags={activeFilterTags}
                onRangeSelect={(range) => setSelectedAgeRange(toggleAgeGroup(selectedAgeRange, range))}
                selectedRanges={groupsInRange(selectedAgeRange)}
              />
            </div>

            {/* Birthdays (mobile shows BirthdayBanner instead) */}
            <div className="hidden sm:block min-w-0 order-5">
              <BirthdaysCard 
                id="birthdays-card"
                birthdays={birthdays}
                loading={false}
                unitName={unitName}
                className={cn(
                  activeTutorial === "birthdays" && "tutorial-highlight"
                )}
              />
            </div>

            {/* Status distribution */}
            <div className="min-w-0 order-1 md:order-2">
              <EmployeesChart
                ref={snapshotRef}
                stats={chartStats}
                total={chartTotal}
                totalEmployeesInScope={totalEmployees}
                onStatusClick={handleStatusClick}
                hasArchiveAccess={true}
                onRequestRestore={() => setRestoreDialogOpen(true)}
                unitName={unitName}
                selectedDate={selectedDate}
                selectedStatusId={selectedStatusId}
                filterTags={activeFilterTags}
                title="חלוקת סטטוסים"
              />
            </div>

            {/* Unit comparison */}
            <div className="min-w-0 order-3 md:order-3">
              <StatsComparisonCard
                ref={comparisonRef}
                data={comparisonStats}
                selectedDate={selectedDate}
                loading={comparisonLoading}
                days={comparisonRange}
                unitName={unitName}
                filterTags={activeFilterTags}
                canGoBack={canGoBack}
                onGoBack={handleGoBack}
                selectedUnitId={
                  cleanTeamId ? parseInt(cleanTeamId.split(",")[0]) :
                  cleanSectionId ? parseInt(cleanSectionId.split(",")[0]) :
                  cleanDeptId ? parseInt(cleanDeptId.split(",")[0]) : null
                }
                selectedUnitIds={
                  cleanTeamId ? cleanTeamId.split(",").map(Number).filter(Boolean) :
                  cleanSectionId ? cleanSectionId.split(",").map(Number).filter(Boolean) :
                  cleanDeptId ? cleanDeptId.split(",").map(Number).filter(Boolean) : undefined
                }
                onUnitClick={(unitId, level) => {
                  const currentStr = level === 'department' ? cleanDeptId : level === 'section' ? cleanSectionId : cleanTeamId;
                  const currentIds = currentStr ? currentStr.split(",").filter(Boolean) : [];
                  const idStr = unitId.toString();
                  const nextIds = currentIds.includes(idStr)
                    ? currentIds.filter((id) => id !== idStr)
                    : [...currentIds, idStr];
                  handleFilterChange(level as any, nextIds);

                  setTimeout(() => {
                    const tableEl = document.getElementById("status-details-table");
                    if (tableEl) {
                      tableEl.scrollIntoView({ behavior: "smooth", block: "start" });
                    }
                  }, 120);
                }}
              />
            </div>
          </div>

          {/* Status Details Table (Full Width) */}
          {!user?.is_temp_commander && (
            <div id="status-details-table" className="w-full">
              <DashboardStatusTable
                isAvailable={isAvailable}
                statusId={selectedStatusData?.id || null}
                statusName={selectedStatusData?.name || ""}
                statusColor={selectedStatusData?.color || ""}
                departmentId={cleanDeptId}
                sectionId={cleanSectionId}
                teamId={cleanTeamId}
                date={format(selectedDate, "yyyy-MM-dd")}
                serviceTypes={selectedServiceTypes}
                unitName={unitName}
                onClose={() => {
                  setSelectedStatusData(null);
                  setSelectedStatusId(null);
                  if (cleanTeamId) handleFilterChange("team", "");
                  else if (cleanSectionId) handleFilterChange("section", "");
                  else if (cleanDeptId) handleFilterChange("department", "");
                }}
              />
            </div>
          )}
          </>)}
        </div>

        <WhatsAppReportDialog
          open={whatsAppDialogOpen}
          onOpenChange={setWhatsAppDialogOpen}
          currentStats={stats}
          unitName={unitName}
          isFiltered={activeFilterInfo.hasActive}
        />

        <RestorationRequestDialog
          open={restoreDialogOpen}
          onOpenChange={setRestoreDialogOpen}
          targetDate={selectedDate}
        />

        <WhatsAppBroadcastModal
          open={whatsappBroadcastOpen}
          onOpenChange={setWhatsappBroadcastOpen}
        />

        {/* Mobile Filter Dialog */}
        <Dialog open={filterOpen} onOpenChange={setFilterOpen}>
          <DialogContent className="p-0 sm:p-0 border-none sm:border sm:border-border/60 dark:sm:border-white/10 rounded-t-[2.2rem] rounded-b-none sm:rounded-2xl shadow-2xl max-h-[92dvh] sm:max-h-[85vh] sm:max-w-lg">
            <DashboardFilters
              structure={structure}
              statuses={allStatusTypes.map((s: any) => ({ status_id: s.id, status_name: s.name, color: s.color }))}
              allStatusTypes={allStatusTypes}
              selectedDeptId={selectedDeptId}
              selectedSectionId={selectedSectionId}
              selectedTeamId={selectedTeamId}
              selectedStatuses={selectedStatusNames}
              serviceTypes={serviceTypes}
              selectedServiceTypes={selectedServiceTypes}
              selectedAgeRange={selectedAgeRange}
              onFilterChange={handleFilterChange}
              canSelectDept={canSelectDept}
              canSelectSection={canSelectSection}
              canSelectTeam={canSelectTeam}
              hasActiveFiltersExternal={activeFilterInfo.hasActive}
              activeFilterCountExternal={activeFilterInfo.count}
              user={user}
              isMobile={true}
              onClose={() => setFilterOpen(false)}
            />
          </DialogContent>
        </Dialog>
        <GlobalEventModal
          isOpen={globalEventOpen}
          onClose={() => setGlobalEventOpen(false)}
          statusTypes={allStatusTypes}
          structure={structure}
        />
      </div>
    </div>
  );
}

