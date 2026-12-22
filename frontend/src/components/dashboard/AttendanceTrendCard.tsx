import { useRef, useMemo, useState, useEffect, forwardRef, useImperativeHandle } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BarChart3, ChevronRight, ChevronLeft, CalendarIcon, Archive, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  ReferenceLine,
} from "recharts";
import {
  format,
  parseISO,
  isSameDay,
  getMonth,
  addDays,
  startOfDay,
  subMonths,
  addMonths,
  isSameMonth,
  isBefore,
} from "date-fns";
import { toPng, toBlob } from "html-to-image";
import { toast } from "sonner";
import { DashboardCard, DashboardCardHeader, DashboardEmpty, DashboardLoading, SegmentedControl, dashboardStyles } from "./DashboardCard";

const HEBREW_MONTHS = [
  "ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
  "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר",
];

const HEBREW_MONTHS_SHORT = [
  "ינו'", "פבר'", "מרץ", "אפר'", "מאי", "יוני",
  "יולי", "אוג'", "ספט'", "אוק'", "נוב'", "דצמ'",
];

interface TrendData {
  date?: string;
  date_str?: string;
  total_count?: number;
  total_employees?: number;
  present_count: number;
  absent_count?: number;
  percentage?: number;
}

interface AttendanceTrendCardProps {
  data: TrendData[];
  loading?: boolean;
  range: number;
  className?: string;
  unitName?: string;
  subtitle?: string;
  selectedDate?: Date;
  onDateSelect?: (date: Date) => void;
  onRangeChange?: (range: number) => void;
  trendMode?: "rolling" | "month";
  onTrendModeChange?: (mode: "rolling" | "month") => void;
  selectedMonth?: Date;
  onMonthSelect?: (month: Date) => void;
  onRequestRestore?: (date: Date) => void;
  filterTags?: string[];
  hideHeader?: boolean;
  compact?: boolean;
  totalEmployees?: number;
}

export const AttendanceTrendCard = forwardRef(
  function AttendanceTrendCard(
    {
      data = [],
      loading,
      range = 30,
      className,
      unitName = "כלל היחידה",
      subtitle,
      selectedDate = new Date(),
      onDateSelect,
      onRangeChange,
      trendMode,
      onTrendModeChange,
      selectedMonth,
      onMonthSelect,
      onRequestRestore,
      hideHeader = false,
      compact = false,
      filterTags = [],
      totalEmployees = 0,
    }: AttendanceTrendCardProps,
    ref: any
  ) {
    const cardRef = useRef<HTMLDivElement>(null);

    useImperativeHandle(ref, () => ({
      download: handleDownload,
      share: handleWhatsAppShare,
    }));

    const handleDownload = async () => {
      if (!cardRef.current) return;
      try {
        const dataUrl = await toPng(cardRef.current, {
          backgroundColor: "#ffffff",
          cacheBust: true,
          quality: 0.95,
          filter: (node) => {
            if (node.classList && node.classList.contains("no-export")) {
              return false;
            }
            return true;
          },
        });
        const link = document.createElement("a");
        link.download = `מגמת_נוכחות_${format(selectedDate, "yyyy-MM-dd")}.png`;
        link.href = dataUrl;
        link.click();
        toast.success("הגרף הורד בהצלחה");
      } catch (err) {
        toast.error("שגיאה בהורדת הגרף");
      }
    };

    const handleWhatsAppShare = async () => {
      if (!cardRef.current) return;
      try {
        const blob = await toBlob(cardRef.current, {
          backgroundColor: "#ffffff",
          cacheBust: true,
          quality: 0.95,
          filter: (node) => {
            if (node.classList && node.classList.contains("no-export")) {
              return false;
            }
            return true;
          },
        });
        if (!blob) return;
        const message = `*מגמת נוכחות וזמינות - ${unitName}*\nתאריך דוח: ${format(selectedDate, "dd/MM/yyyy")}\nטווח: ${range} ימים אחרונים`;
        const file = new File([blob], `attendance-trend.png`, {
          type: "image/png",
        });
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: "מגמת נוכחות וזמינות", text: message });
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

    const chartData = useMemo(() => {
      const rawList = Array.isArray(data) 
        ? data 
        : ((data as any)?.trend || (data as any)?.data || []);

      const todayDate = new Date();

      return rawList.map((item: any) => {
        const rawDate = item.date || item.date_str || "";
        let formattedDate = rawDate;
        let itemDate: Date | null = null;
        try {
          if (rawDate.includes("-")) {
            itemDate = parseISO(rawDate);
            formattedDate = format(itemDate, "dd/MM");
          }
        } catch {
          formattedDate = rawDate;
        }

        const total = item.total_count ?? item.total_employees ?? totalEmployees ?? 0;
        const present = item.present_count ?? 0;
        const pct: number | null =
          item.percentage === null ? null : item.percentage ?? (total > 0 ? Math.round((present / total) * 100) : 0);
        const isToday = itemDate ? isSameDay(itemDate, todayDate) : false;
        const isSelected = itemDate && selectedDate ? isSameDay(itemDate, selectedDate) : false;

        return {
          rawDate,
          formattedDate,
          present,
          total,
          percentage: pct,
          isToday,
          isSelected,
        };
      });
    }, [data, totalEmployees, selectedDate]);

    const averagePct = useMemo(() => {
      // Days nobody reported on are not 0% days: they stay out of the average
      const reported = chartData.filter((day: { percentage: number | null }) => day.percentage !== null);
      if (!reported.length) return null;
      return Math.round(reported.reduce((acc: number, day: { percentage: number }) => acc + day.percentage, 0) / reported.length);
    }, [chartData]);

    const handleBarClick = (entry: any) => {
      if (!onDateSelect || !entry) return;
      const rawDate = entry.rawDate || entry.date || entry.date_str;
      if (!rawDate) return;

      try {
        let targetDate: Date;
        if (typeof rawDate === "string" && rawDate.includes("-")) {
          const parts = rawDate.split("T")[0].split("-").map(Number);
          targetDate = new Date(parts[0], parts[1] - 1, parts[2]);
        } else {
          targetDate = parseISO(rawDate);
        }

        const today = new Date();
        if (entry.isSelected && !isSameDay(targetDate, today)) {
          onDateSelect(today);
        } else {
          onDateSelect(targetDate);
        }
      } catch (err) {
        console.error("Error selecting date from trend chart:", err);
      }
    };

    const [containerWidth, setContainerWidth] = useState<number>(600);
    const [calendarOpen, setCalendarOpen] = useState(false);

    useEffect(() => {
      if (!cardRef.current) return;
      const updateWidth = () => {
        if (cardRef.current) {
          const w = cardRef.current.clientWidth;
          if (w > 0) setContainerWidth(w);
        }
      };
      updateWidth();

      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.contentRect.width > 0) {
            setContainerWidth(entry.contentRect.width);
          }
        }
      });

      observer.observe(cardRef.current);
      return () => observer.disconnect();
    }, []);

    // Responsive columns: on mobile, sample columns (every ~4 days) so all fit on ONE screen with generous gaps
    const displayedData = useMemo(() => {
      if (!chartData.length) return [];
      const total = chartData.length;

      // On desktop (width >= 600px) or if total <= 8 (weekly 7 days), show all columns
      if (containerWidth >= 600 || total <= 8) {
        return chartData;
      }

      // On mobile / narrow screens:
      // Show ~7-8 columns that fit comfortably with generous gaps (~35px per column slot)
      const effectiveWidth = Math.max(260, containerWidth - 45);
      const targetColumns = Math.max(6, Math.min(9, Math.floor(effectiveWidth / 35)));
      const step = Math.max(2, Math.round((total - 1) / (targetColumns - 1)));

      const indices = new Set<number>();
      // 1. Current date (today) is ALWAYS the primary anchor on the right
      indices.add(total - 1);

      // 2. Step backwards (e.g. every 4 days)
      let curr = total - 1 - step;
      while (curr >= 0) {
        indices.add(curr);
        curr -= step;
      }

      // 3. Include start date if not too close
      const earliest = Math.min(...Array.from(indices));
      if (earliest >= Math.floor(step * 0.75)) {
        indices.add(0);
      }

      // 4. Ensure currently selected date is always visible
      const selectedIndex = chartData.findIndex((d: any) => d.isSelected);
      if (selectedIndex !== -1) {
        indices.add(selectedIndex);
      }

      const sortedIndices = Array.from(indices).sort((a, b) => a - b);
      return sortedIndices.map((i) => chartData[i]).filter(Boolean);
    }, [chartData, containerWidth]);

    // Responsive ticks: for mobile sampled view (<= 8 columns), show date on each column
    const visibleTicks = useMemo(() => {
      if (!displayedData.length) return [];
      // On mobile / sampled view (8 or fewer columns), display date for all of them
      if (displayedData.length <= 8) {
        return displayedData.map((d: any) => d.formattedDate);
      }

      // On desktop with full columns:
      const effectiveWidth = Math.max(260, containerWidth - 60);
      const maxLabels = Math.max(4, Math.min(10, Math.floor(effectiveWidth / 65)));
      const idealStep = Math.max(2, Math.round((displayedData.length - 1) / (maxLabels - 1)));

      const tickIndices = new Set<number>();
      tickIndices.add(displayedData.length - 1); // Rightmost item always labeled (Today)

      let curr = displayedData.length - 1 - idealStep;
      while (curr >= 0) {
        tickIndices.add(curr);
        curr -= idealStep;
      }

      const firstTick = Math.min(...Array.from(tickIndices));
      if (firstTick >= Math.floor(idealStep * 0.75)) {
        tickIndices.add(0);
      }

      const sorted = Array.from(tickIndices).sort((a, b) => a - b);
      return sorted.map((idx) => displayedData[idx]?.formattedDate).filter(Boolean);
    }, [displayedData, containerWidth]);

    const hasCustomSelection = useMemo(() => {
      return chartData.some((d: any) => d.isSelected && !d.isToday);
    }, [chartData]);

    const ranges = [
      { label: "שבועי", value: 7 },
      { label: "חודשי", value: 30 },
    ];

    // ── Mode and Period state ─────────────────────────────────────────
    const [internalMode, setInternalMode] = useState<"rolling" | "month">("rolling");
    const [internalMonth, setInternalMonth] = useState<Date>(selectedDate || new Date());

    const currentMode = trendMode ?? internalMode;
    const currentMonth = selectedMonth ?? internalMonth;

    const effectiveDate = selectedDate ?? new Date();
    const today = startOfDay(new Date());
    const threeMonthsAgo = useMemo(() => subMonths(today, 3), [today]);

    // Check if at current period
    const isAtCurrentPeriod = useMemo(() => {
      if (currentMode === "month") {
        return isSameMonth(currentMonth, today);
      }
      return startOfDay(effectiveDate) >= today;
    }, [currentMode, currentMonth, effectiveDate, today]);

    // Months available for full calendar view (last 4 months accessible, 5th+ archived)
    const availableMonths = useMemo(() => {
      const months = [];
      for (let i = 0; i <= 5; i++) {
        const d = subMonths(today, i);
        const isArchived = i > 3; // > 3 months is archived
        months.push({
          date: d,
          monthIndex: getMonth(d),
          year: d.getFullYear(),
          name: HEBREW_MONTHS[getMonth(d)],
          shortName: HEBREW_MONTHS_SHORT[getMonth(d)],
          isArchived,
          offset: i,
        });
      }
      return months;
    }, [today]);

    // Rolling 30 label calculation (e.g. ספט' / אוג')
    const periodLabelFor30 = useMemo(() => {
      const rollingEnd = effectiveDate;
      const rollingStart = addDays(effectiveDate, -29);
      const endM = getMonth(rollingEnd);
      const startM = getMonth(rollingStart);
      if (endM !== startM) {
        return `${HEBREW_MONTHS_SHORT[endM]} / ${HEBREW_MONTHS_SHORT[startM]}`;
      }
      return HEBREW_MONTHS[endM];
    }, [effectiveDate]);

    const showToday = !isAtCurrentPeriod || currentMode === "month";

    const periodLabel = useMemo(() => {
      if (range === 7) {
        // Weekly: show date span
        const weekEnd = effectiveDate;
        const weekStart = addDays(effectiveDate, -(range - 1));
        return `${format(weekStart, "dd/MM")} – ${format(weekEnd, "dd/MM")}`;
      }

      if (currentMode === "month") {
        // Calendar month: show month name + year
        const mName = HEBREW_MONTHS[getMonth(currentMonth)];
        const currentYear = new Date().getFullYear();
        return currentMonth.getFullYear() !== currentYear
          ? `${mName} ${currentMonth.getFullYear()}`
          : mName;
      }

      // Rolling 30 days
      return periodLabelFor30;
    }, [effectiveDate, range, currentMode, currentMonth, periodLabelFor30]);

    const handleNavPrev = () => {
      if (currentMode === "month") {
        const prevMonth = subMonths(currentMonth, 1);
        if (isBefore(prevMonth, threeMonthsAgo)) {
          if (onRequestRestore) {
            onRequestRestore(prevMonth);
          } else {
            toast.error("חודש זה נמצא בארכיון (מעל 3 חודשים אחורה)");
          }
          return;
        }
        setInternalMonth(prevMonth);
        onMonthSelect?.(prevMonth);
        return;
      }

      // Rolling mode
      const newDate = addDays(effectiveDate, -range);
      if (isBefore(newDate, threeMonthsAgo)) {
        if (onRequestRestore) {
          onRequestRestore(newDate);
        } else {
          toast.error("תאריך זה נמצא בארכיון (מעל 3 חודשים אחורה)");
        }
        return;
      }
      onDateSelect?.(newDate);
    };

    const handleNavNext = () => {
      if (isAtCurrentPeriod) return;

      if (currentMode === "month") {
        const nextMonth = addMonths(currentMonth, 1);
        const target = nextMonth > today ? today : nextMonth;
        setInternalMonth(target);
        onMonthSelect?.(target);
        return;
      }

      // Rolling mode
      const candidate = addDays(effectiveDate, range);
      const next = candidate > today ? today : candidate;
      onDateSelect?.(next);
    };
    // ─────────────────────────────────────────────────────────────────

    return (
      <DashboardCard ref={cardRef} id="attendance-trend-card" bare={compact} className={className}>
        {!hideHeader && (
          <DashboardCardHeader
            title="מגמת נוכחות"
            subtitle={
              subtitle ||
              (averagePct === null ? (
                "אחוז הנוכחים בכל יום"
              ) : (
                <>
                  ממוצע בתקופה <span className="font-semibold text-foreground tabular-nums">{averagePct}%</span>
                </>
              ))
            }
            tags={filterTags}
            className="flex-col sm:flex-row"
            actionsClassName="w-full sm:w-auto"
          >
            {/* Phones: a full-width row, the period selector stretches and the range toggle sits beside it.
                With the "היום" button there is no room for three, so the selector takes its own row. */}
            <div className="no-export flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto">
              {/* Jump to today (only when not on current period) */}
              {showToday && (
                <button
                  type="button"
                  onClick={() => {
                    onTrendModeChange?.("rolling");
                    setInternalMode("rolling");
                    onRangeChange?.(30);
                    onDateSelect?.(new Date());
                  }}
                  className={cn(dashboardStyles.textButton, dashboardStyles.focusRing, "order-2 sm:order-none")}
                >
                  היום
                </button>
              )}
                <div className={cn(
                  "flex-1 sm:flex-none min-w-0 inline-flex items-center justify-between h-9 sm:h-7 rounded-lg border border-border/60 bg-card/70 dark:bg-card/50 overflow-hidden order-1 sm:order-none",
                  showToday && "basis-full sm:basis-auto",
                )}>
                  {/* תקופה קודמת (visually right in RTL) */}
                  <button
                    type="button"
                    onClick={handleNavPrev}
                    className="w-9 h-9 sm:w-7 sm:h-7 shrink-0 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    title="תקופה קודמת"
                    aria-label="תקופה קודמת"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>

                  {/* Clickable date label → opens popover */}
                  <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className={cn(
                          "flex-1 sm:flex-none min-w-0 inline-flex items-center justify-center gap-1.5 px-1 h-9 sm:h-7 text-xs font-medium text-foreground transition-colors cursor-pointer select-none hover:text-primary",
                          calendarOpen && "text-primary"
                        )}
                        title="בחר תקופה או חודש ספציפי"
                      >
                        <CalendarIcon className="w-3.5 h-3.5 shrink-0 text-muted-foreground max-[379px]:hidden" aria-hidden="true" />
                        <span className="tabular-nums truncate">{periodLabel}</span>
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      className="w-80 p-0 shadow-xl border border-border/60 rounded-2xl overflow-hidden"
                      align="start"
                      side="bottom"
                      sideOffset={6}
                    >
                      {/* Header */}
                      <div className="px-3.5 py-2.5 border-b border-border/40 bg-muted/20 flex items-center justify-between">
                        <span className="text-xs font-bold text-foreground">בחירת טווח ותקופה</span>
                        <span className="text-[10px] text-muted-foreground">עד 3 חודשים אחורה</span>
                      </div>

                      <div className="p-3 space-y-3">
                        {/* Quick options */}
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-semibold text-muted-foreground block pr-1">תצוגה שוטפת</span>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onRangeChange?.(30);
                                onTrendModeChange?.("rolling");
                                setInternalMode("rolling");
                                onDateSelect?.(new Date());
                                setCalendarOpen(false);
                              }}
                              className={cn(
                                "flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer",
                                range === 30 && currentMode === "rolling"
                                  ? "bg-primary text-primary-foreground border-primary"
                                  : "bg-muted/40 hover:bg-muted/80 text-foreground border-border/50"
                              )}
                            >
                              <span>30 יום</span>
                              <span className="text-[10px] opacity-80">({periodLabelFor30})</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                onRangeChange?.(7);
                                onTrendModeChange?.("rolling");
                                setInternalMode("rolling");
                                onDateSelect?.(new Date());
                                setCalendarOpen(false);
                              }}
                              className={cn(
                                "flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer",
                                range === 7 && currentMode === "rolling"
                                  ? "bg-primary text-primary-foreground border-primary"
                                  : "bg-muted/40 hover:bg-muted/80 text-foreground border-border/50"
                              )}
                            >
                              <span>7 ימים</span>
                              <span className="text-[10px] opacity-80">שבועי</span>
                            </button>
                          </div>
                        </div>

                        {/* Calendar Months */}
                        <div className="space-y-1.5">
                          <span className="text-[11px] font-semibold text-muted-foreground block pr-1">לפי חודש קלנדרי (מלא)</span>
                          <div className="grid grid-cols-2 gap-1.5">
                            {availableMonths.map((m) => {
                              const isSelected = currentMode === "month" && isSameMonth(currentMonth, m.date);
                              if (m.isArchived) {
                                return (
                                  <button
                                    key={m.name + m.year}
                                    type="button"
                                    onClick={() => {
                                      onRequestRestore?.(m.date);
                                      setCalendarOpen(false);
                                    }}
                                    className="flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-medium border border-dashed border-border/60 bg-muted/20 text-muted-foreground hover:bg-amber-500/10 hover:text-amber-700 dark:hover:text-amber-400 hover:border-amber-500/40 transition-all cursor-pointer"
                                    title="חודש זה בארכיון - לחץ להגשת בקשת שחזור"
                                  >
                                    <span className="truncate">{m.name}</span>
                                    <span className="flex items-center gap-1 text-[10px] text-amber-600 dark:text-amber-400">
                                      <Lock className="w-2.5 h-2.5" />
                                      ארכיון
                                    </span>
                                  </button>
                                );
                              }

                              return (
                                <button
                                  key={m.name + m.year}
                                  type="button"
                                  onClick={() => {
                                    onTrendModeChange?.("month");
                                    setInternalMode("month");
                                    onMonthSelect?.(m.date);
                                    setInternalMonth(m.date);
                                    onRangeChange?.(30);
                                    setCalendarOpen(false);
                                  }}
                                  className={cn(
                                    "flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer",
                                    isSelected
                                      ? "bg-primary text-primary-foreground border-primary"
                                      : "bg-muted/40 hover:bg-muted/80 text-foreground border-border/50"
                                  )}
                                >
                                  <span>{m.name}</span>
                                  {m.offset === 0 ? (
                                    <span className="text-[9px] px-1 py-0.2 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 font-bold">נוכחי</span>
                                  ) : (
                                    <span className="text-[10px] opacity-70">{m.year}</span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Footer */}
                      <div className="p-2.5 border-t border-border/30 bg-muted/20 flex items-center justify-between text-[11px]">
                        <span className="text-muted-foreground flex items-center gap-1">
                          <Archive className="w-3 h-3 text-amber-500" />
                          מעל 3 חודשים בארכיון
                        </span>
                        {(!isAtCurrentPeriod || currentMode === "month") && (
                          <button
                            type="button"
                            onClick={() => {
                              onTrendModeChange?.("rolling");
                              setInternalMode("rolling");
                              onRangeChange?.(30);
                              onDateSelect?.(new Date());
                              setCalendarOpen(false);
                            }}
                            className="font-semibold text-primary hover:underline cursor-pointer"
                          >
                            חזרה להיום
                          </button>
                        )}
                      </div>
                    </PopoverContent>
                  </Popover>

                  {/* תקופה הבאה (visually left in RTL) */}
                  <button
                    type="button"
                    onClick={handleNavNext}
                    disabled={isAtCurrentPeriod}
                    className={cn(
                      "w-9 h-9 sm:w-7 sm:h-7 shrink-0 flex items-center justify-center transition-colors",
                      isAtCurrentPeriod
                        ? "text-muted-foreground/25 cursor-default"
                        : "text-muted-foreground hover:text-foreground cursor-pointer"
                    )}
                    title="תקופה הבאה"
                    aria-label="תקופה הבאה"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                </div>

              <SegmentedControl
                className="order-3 sm:order-none ms-auto sm:ms-0"
                label="טווח התצוגה"
                value={range}
                onChange={(value) => {
                  onRangeChange?.(value);
                  if (value === 7) {
                    onTrendModeChange?.("rolling");
                    setInternalMode("rolling");
                  }
                  onDateSelect?.(new Date());
                }}
                options={ranges}
              />
            </div>
          </DashboardCardHeader>
        )}

        {loading && chartData.length === 0 ? (
          <DashboardLoading label="טוען מגמת נוכחות..." />
        ) : chartData.length === 0 ? (
          <DashboardEmpty icon={BarChart3} title="אין נתוני מגמה לתקופה זו" />
        ) : (
          <div className="flex-1 flex flex-col px-4 pt-4 pb-4 sm:px-5 sm:pt-5 sm:pb-4 min-h-0">
            {hideHeader && averagePct !== null && (
              <div className="flex items-baseline gap-1.5 mb-3">
                <span className={dashboardStyles.figure}>{averagePct}%</span>
                <span className="text-xs text-muted-foreground">ממוצע בתקופה</span>
              </div>
            )}
            {/* Time runs left to right, so the plot itself is LTR */}
            <div className="flex-1 w-full min-h-[190px] lg:min-h-[max(210px,28vh)] min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={190} initialDimension={{ width: 450, height: 200 }}>
                <BarChart
                  data={displayedData}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                  barCategoryGap={displayedData.length <= 8 ? "30%" : "22%"}
                  className="cursor-pointer"
                  onClick={(state) => {
                    // The whole day column is the click target, not just the painted bar
                    if (state?.activeTooltipIndex == null) return;
                    handleBarClick(displayedData[Number(state.activeTooltipIndex)]);
                  }}
                >
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.7} />
                  <XAxis
                    dataKey="formattedDate"
                    ticks={visibleTicks}
                    interval={0}
                    axisLine={false}
                    tickLine={false}
                    tick={({ x, y, payload }: any) => {
                      const entry = displayedData.find((d: any) => d.formattedDate === payload.value);
                      const isEmphasized = hasCustomSelection ? entry?.isSelected : entry?.isToday;
                      return (
                        <text
                          x={x}
                          y={y}
                          dy={14}
                          textAnchor="middle"
                          fontSize={11}
                          fontWeight={isEmphasized ? 600 : 400}
                          fill={isEmphasized ? "var(--foreground)" : "var(--muted-foreground)"}
                        >
                          {payload.value}
                        </text>
                      );
                    }}
                  />
                  <YAxis
                    width={38}
                    domain={[0, 100]}
                    ticks={[0, 50, 100]}
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    tickFormatter={(val) => `${val}%`}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--muted)", fillOpacity: 0.6 }}
                    isAnimationActive={false}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload;
                      return (
                        <div dir="rtl" className="bg-popover border border-border rounded-lg shadow-lg px-3 py-2 text-right min-w-[120px]">
                          <p className="text-xs text-muted-foreground">
                            {d.formattedDate}
                            {d.isToday && " · היום"}
                          </p>
                          {d.percentage === null ? (
                            <p className="text-[13px] font-medium text-foreground">אין דיווח ליום הזה</p>
                          ) : (
                            <>
                              <p className="text-base font-semibold text-foreground tabular-nums leading-6">{Math.round(d.percentage)}%</p>
                              <p className="text-xs text-muted-foreground tabular-nums">
                                {d.present} מתוך {d.total} נוכחים
                              </p>
                            </>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Bar dataKey="percentage" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}>
                    {displayedData.map((entry: any) => {
                      // One hue: the day in focus is solid, the rest is the same accent, lighter
                      const isFocus = hasCustomSelection ? entry.isSelected : entry.isToday;
                      return (
                        <Cell
                          key={entry.rawDate}
                          fill="var(--primary)"
                          fillOpacity={isFocus ? 1 : 0.35}
                          className="outline-none transition-[fill-opacity] duration-150"
                        />
                      );
                    })}
                  </Bar>
                  {averagePct !== null && averagePct > 0 && (
                    <ReferenceLine y={averagePct} stroke="var(--muted-foreground)" strokeDasharray="4 4" strokeOpacity={0.7} />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </DashboardCard>
    );
  }
);
