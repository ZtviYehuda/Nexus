import {
  useRef,
  useMemo,
  forwardRef,
  useImperativeHandle,
  useState,
  useEffect,
} from "react";
import { ArrowRight, BarChart3, PieChart as PieChartIcon } from "lucide-react";
import { PieChart, Pie, Cell, ResponsiveContainer } from "recharts";
import { toPng, toBlob } from "html-to-image";
import { toast } from "sonner";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { DashboardCard, DashboardCardHeader, DashboardEmpty, SegmentedControl, dashboardStyles } from "./DashboardCard";

interface EmployeesChartProps {
  stats: {
    status_id: number;
    status_name: string;
    count: number;
    color: string;
  }[];
  total: number;
  loading?: boolean;
  onStatusClick?: (statusId: number, statusName: string, color: string) => void;
  title?: string;
  unitName?: string;
  totalInUnit?: number;
  totalEmployeesInScope?: number;
  selectedUnitId?: number | null;
  selectedDate?: Date;
  selectedStatusId?: number | null;
  filterTags?: string[];
  hasArchiveAccess?: boolean;
  onRequestRestore?: () => void;
  hideHeader?: boolean;
  compact?: boolean;
}

const OFFICE_GROUP_NAME = "משרד";
const OFFICE_SUB_STATUSES = ["משרד", "מתקן חיצוני", "מהבית", "שטח"];

const EmployeesChartComponent = (
  {
    stats,
    total,
    onStatusClick,
    title = "מצבת כוח אדם",
    selectedDate = new Date(),
    unitName = "כלל היחידה",
    selectedStatusId = null,
    filterTags = [],
    compact = false,
    hideHeader = false,
  }: EmployeesChartProps,
  ref: any,
) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [chartType, setChartType] = useState<"pie" | "bar">("pie");
  const [isOfficeSelected, setIsOfficeSelected] = useState(false);
  const [hoveredEntry, setHoveredEntry] = useState<any | null>(null);

  useImperativeHandle(ref, () => ({
    download: handleDownload,
    share: handleWhatsAppShare,
  }));

  const handleDownload = async () => {
    if (!cardRef.current) return;
    try {
      const dataUrl = await toPng(cardRef.current, {
        cacheBust: true,
        backgroundColor: "white",
        filter: (node: HTMLElement) => !node.classList?.contains("no-export"),
      } as any);
      const link = document.createElement("a");
      link.download = `attendance-snapshot-${format(selectedDate, "yyyy-MM-dd")}.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      toast.error("שגיאה בהורדת הגרף");
    }
  };

  const handleWhatsAppShare = async () => {
    if (cardRef.current === null) return;
    try {
      const blob = await toBlob(cardRef.current, {
        cacheBust: true,
        backgroundColor: "#ffffff",
        filter: (node: HTMLElement) => !node.classList?.contains("no-export"),
      } as any);
      if (!blob) return;
      const message = `*${title} - ${unitName}*\nתאריך דוח: ${format(selectedDate, "dd/MM/yyyy")}\n\nסיכום: ${total} שוטרים ביחידה.`;
      const file = new File([blob], `attendance-snapshot.png`, {
        type: "image/png",
      });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title, text: message });
        return;
      }
      window.open(
        `https://wa.me/?text=${encodeURIComponent(message)}`,
        "_blank",
      );
    } catch (err) {
      toast.error("שגיאה בשיתוף");
    }
  };

  // Sync isOfficeSelected with global selection
  useEffect(() => {
    if (selectedStatusId === null) {
      // Keep drill-down state on filter clear so it does not close suddenly
      return;
    }
    const selectedStatus = stats.find((s) => s.status_id === selectedStatusId);
    if (
      selectedStatus &&
      OFFICE_SUB_STATUSES.includes(selectedStatus.status_name)
    ) {
      setIsOfficeSelected(true);
    } else if (selectedStatusId !== -999) {
      setIsOfficeSelected(false);
    }
  }, [selectedStatusId, stats]);

  // Office is a group only when there is something to break down (home, field, external...)
  const hasOfficeBreakdown =
    (stats || []).filter((s) => OFFICE_SUB_STATUSES.includes(s.status_name) && s.count > 0).length > 1;
  const showOfficeBreakdown = isOfficeSelected && hasOfficeBreakdown;

  const { chartData, officeSubItems, displayTotal } = useMemo(() => {
    let activeStats = stats || [];

    if (activeStats.length === 0) return { chartData: [], officeSubItems: [], displayTotal: 0 };

    const priorityMap: Record<string, number> = {
      משרד: 1,
      נוכח: 1,
      תגבור: 2,
      קורס: 3,
      חופשה: 4,
      חולה: 6,
      "לא דווח": 7,
    };

    const officeItems = activeStats.filter((s) =>
      OFFICE_SUB_STATUSES.includes(s.status_name),
    );
    const nonOfficeItems = activeStats.filter(
      (s) => !OFFICE_SUB_STATUSES.includes(s.status_name),
    );

    const totalOfficeCount = officeItems.reduce(
      (acc, curr) => acc + curr.count,
      0,
    );
    const mainOfficeColor =
      officeItems.find((s) => s.status_name === "משרד")?.color || "#22c55e";

    if (showOfficeBreakdown) {
      const data = officeItems.map((item) => {
        const rawName = item.status_name?.trim() || "";
        const name = rawName || "לא דווח";
        return {
          id: item.status_id === null ? -1 : item.status_id,
          name,
          value: item.count,
          fill: item.color || "#94a3b8",
          percentage:
            totalOfficeCount > 0 ? Math.round((item.count / totalOfficeCount) * 100) : 0,
          isGroup: false,
        };
      });
      const sortedData = data.sort(
        (a, b) =>
          (priorityMap[a.name] || 99) - (priorityMap[b.name] || 99),
      );
      return { chartData: sortedData, officeSubItems: officeItems, displayTotal: totalOfficeCount };
    }

    const processedStats = [
      ...nonOfficeItems,
      ...(!hasOfficeBreakdown
        ? officeItems
        : [
            {
              status_id: -999,
              status_name: OFFICE_GROUP_NAME,
              count: totalOfficeCount,
              color: mainOfficeColor,
              isGroup: true,
            },
          ]),
    ];

    const sortedStats = processedStats.sort(
      (a, b) =>
        (priorityMap[a.status_name] || 99) - (priorityMap[b.status_name] || 99),
    );
    const baseTotal = sortedStats.reduce((a, b) => a + b.count, 0);

    const data = sortedStats.map((item) => {
      const rawName = item.status_name?.trim() || "";
      const name =
        rawName === "חופשה חול" || rawName === 'חופשה חו"ל'
          ? "חו' חול"
          : rawName || "לא דווח";
      return {
        id: item.status_id === null ? -1 : item.status_id,
        name,
        value: item.count,
        fill: item.color || "#94a3b8",
        percentage:
          baseTotal > 0 ? Math.round((item.count / baseTotal) * 100) : 0,
        isGroup: (item as any).isGroup,
      };
    });

    return {
      chartData: data,
      officeSubItems: officeItems,
      displayTotal: total && total > 0 ? total : baseTotal,
    };
  }, [stats, showOfficeBreakdown, hasOfficeBreakdown, total]);

  const slices = chartData.filter((entry) => entry.value > 0);

  const isEntrySelected = (entry: (typeof chartData)[number]) =>
    selectedStatusId !== null &&
    selectedStatusId !== -999 &&
    (entry.id === selectedStatusId ||
      (!!entry.isGroup && officeSubItems.some((s) => s.status_id === selectedStatusId)));

  const selectedEntry = slices.find(isEntrySelected) ?? null;
  const focusEntry = hoveredEntry ?? selectedEntry;

  const showWholeUnit = () => {
    onStatusClick?.(null as any, "", "");
    setIsOfficeSelected(false);
    setHoveredEntry(null);
  };

  const handleStatusInteraction = (entry: any) => {
    // A second click on the selected status goes back to the whole unit
    if (isEntrySelected(entry)) {
      showWholeUnit();
      return;
    }
    if (entry.isGroup) setIsOfficeSelected(true);
    onStatusClick?.(entry.id, entry.name, entry.fill);
  };

  const backButton = showOfficeBreakdown && (
    <button
      type="button"
      onClick={showWholeUnit}
      className={cn("no-export", dashboardStyles.textButton, dashboardStyles.focusRing)}
    >
      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
      חזרה
    </button>
  );

  const chartToggle = (
    <SegmentedControl
      label="סוג תרשים"
      className="no-export"
      value={chartType}
      onChange={setChartType}
      options={[
        { value: "pie", label: "תרשים טבעת", icon: PieChartIcon },
        { value: "bar", label: "תרשים עמודות", icon: BarChart3 },
      ]}
    />
  );

  const largest = Math.max(...slices.map((entry) => entry.value), 1);

  return (
    <DashboardCard ref={cardRef} id="attendance-snapshot-card" bare={compact}>
      {hideHeader ? (
        <div className="absolute left-3 top-3 z-10 flex items-center gap-1">
          {backButton}
          {chartToggle}
        </div>
      ) : (
        <DashboardCardHeader
          title={showOfficeBreakdown ? "פירוט משרד" : title}
          subtitle={`${unitName} · ${format(selectedDate, "dd/MM/yyyy")}`}
          tags={filterTags.filter((tag) => tag !== unitName)}
        >
          {backButton}
          {chartToggle}
        </DashboardCardHeader>
      )}

      {slices.length === 0 ? (
        <DashboardEmpty icon={PieChartIcon} title="אין נתונים להצגה" />
      ) : (
        <div className="flex-1 flex items-center justify-center gap-3 @sm:gap-8 px-2 pt-3 pb-3 sm:px-4 sm:py-5">
          {chartType === "pie" && (
            <div className="relative w-[128px] h-[128px] @md:w-[172px] @md:h-[172px] mr-2 shrink-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 128, height: 128 }}>
              <PieChart>
                <Pie
                  data={slices}
                  dataKey="value"
                  cx="50%"
                  cy="50%"
                  innerRadius="74%"
                  outerRadius="98%"
                  startAngle={90}
                  endAngle={-270}
                  paddingAngle={slices.length > 1 ? 2 : 0}
                  minAngle={6}
                  cornerRadius={slices.length > 1 ? 4 : 0}
                  stroke="none"
                  isAnimationActive={false}
                >
                  {slices.map((entry) => (
                    <Cell
                      key={entry.id}
                      fill={entry.fill}
                      fillOpacity={!focusEntry || focusEntry.id === entry.id ? 1 : 0.3}
                      className="cursor-pointer outline-none transition-[fill-opacity] duration-150"
                      onClick={() => handleStatusInteraction(entry)}
                      onMouseEnter={() => setHoveredEntry(entry)}
                      onMouseLeave={() => setHoveredEntry(null)}
                    />
                  ))}
                </Pie>
              </PieChart>
              </ResponsiveContainer>
              <div dir="rtl" className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-5 text-center">
                <span className={cn(dashboardStyles.figure, "text-2xl")}>{focusEntry ? focusEntry.value : displayTotal}</span>
                <span className="mt-1 text-xs text-muted-foreground max-w-full truncate">
                  {focusEntry ? focusEntry.name : "שוטרים"}
                </span>
              </div>
            </div>
          )}

          {/* The list is both the legend and the exact values */}
          <ul className={cn("flex-1 min-w-0", chartType === "pie" ? "max-w-sm @md:max-w-[260px]" : "self-start", hideHeader && chartType === "bar" && "pt-8")}>
            {slices.map((entry) => {
              const selected = isEntrySelected(entry);
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleStatusInteraction(entry)}
                    onMouseEnter={() => setHoveredEntry(entry)}
                    onMouseLeave={() => setHoveredEntry(null)}
                    className={cn(
                      "w-full rounded-lg px-2 py-1.5 text-right text-[13px] leading-5 transition-[background-color,opacity] duration-150 cursor-pointer",
                      dashboardStyles.focusRing,
                      selected ? "bg-primary/[0.08] hover:bg-primary/[0.12]" : "hover:bg-muted/60",
                      selectedEntry && !selected && "opacity-45 hover:opacity-100",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: entry.fill }} aria-hidden="true" />
                      <span className={cn("flex-1 min-w-0 truncate text-foreground", selected && "font-semibold")}>{entry.name}</span>
                      <span className="font-semibold text-foreground tabular-nums">{entry.value}</span>
                      <span className="w-8 text-left text-xs text-muted-foreground tabular-nums">{entry.percentage}%</span>
                    </span>
                    {chartType === "bar" && (
                      <span className="block mt-1 mb-0.5 h-1 rounded-full bg-muted overflow-hidden" aria-hidden="true">
                        <span
                          className="block h-full rounded-full transition-[width] duration-500"
                          style={{ width: `${Math.max((entry.value / largest) * 100, 2)}%`, backgroundColor: entry.fill }}
                        />
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </DashboardCard>
  );
};

export const EmployeesChart = forwardRef(EmployeesChartComponent);
