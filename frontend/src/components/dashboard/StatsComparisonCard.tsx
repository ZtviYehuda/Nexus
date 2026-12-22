import { useRef, forwardRef, useImperativeHandle } from "react";
import { useEmployeeContext } from "@/context/EmployeeContext";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AlertTriangle, ArrowRight, Download, Info, Layers } from "lucide-react";
import { cn } from "@/lib/utils";
import { toPng } from "html-to-image";
import { toast } from "sonner";
import { WhatsAppButton } from "@/components/common/WhatsAppButton";
import { format } from "date-fns";
import { BarRow, DashboardCard, DashboardCardHeader, DashboardEmpty, DashboardLoading, dashboardStyles } from "./DashboardCard";

/** Below this share of available people a unit is flagged */
const LOW_AVAILABILITY = 50;

interface ComparisonStat {
  unit_id: number;
  unit_name: string;
  total_count: number;
  present_count: number;
  absent_count: number;
  unknown_count: number;
  level: string;
}

interface StatsComparisonCardProps {
  data: ComparisonStat[];
  loading?: boolean;
  days: number;
  className?: string;
  onShare?: () => void;
  unitName?: string;
  subtitle?: string;
  selectedDate?: Date;
  selectedUnitId?: number | null;
  selectedUnitIds?: number[];
  onUnitClick?: (unitId: number, level: string) => void;
  filterTags?: string[];
  hideHeader?: boolean;
  compact?: boolean;
  onGoBack?: () => void;
  canGoBack?: boolean;
}

export const StatsComparisonCard = forwardRef(function StatsComparisonCard(
  {
    data = [],
    loading,
    days,
    className,
    onShare,
    unitName = "כלל היחידה",
    subtitle,
    selectedDate = new Date(),
    selectedUnitId,
    selectedUnitIds = [],
    onUnitClick,
    filterTags = [],
    hideHeader = false,
    compact = false,
    onGoBack,
    canGoBack = false,
  }: StatsComparisonCardProps,
  ref: any,
) {
  const cardRef = useRef<HTMLDivElement>(null);
  const { openProfile } = useEmployeeContext();

  useImperativeHandle(ref, () => ({
    share: handleWhatsAppShare,
    download: handleDownload,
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
      link.download = `השוואת_כוחות_${format(selectedDate, "yyyy-MM-dd")}.png`;
      link.href = dataUrl;
      link.click();
      toast.success("התמונה הורדה בהצלחה!");
    } catch (err) {
      console.error("Failed to download image", err);
      toast.error("שגיאה בהורדת התמונה");
    }
  };

  const handleWhatsAppShare = async () => {
    if (onShare) {
      onShare();
      return;
    }
    if (!cardRef.current) return;

    const safeData = Array.isArray(data) ? data : [];
    let message = `*דו״ח השוואת כוח אדם - ${unitName}*\n`;
    message += `תאריך: ${format(selectedDate, "dd/MM/yyyy")}\n\n`;

    safeData.forEach((item) => {
      const pct =
        item.total_count > 0
          ? Math.round((item.present_count / item.total_count) * 100)
          : 0;
      message += `• *${item.unit_name}*: ${pct}% (${item.present_count}/${item.total_count})\n`;
    });

    const encodedMessage = encodeURIComponent(message);
    window.open(`https://wa.me/?text=${encodedMessage}`, "_blank");
  };

  const safeData = Array.isArray(data)
    ? data
    : data && Array.isArray((data as any).comparison)
      ? (data as any).comparison
      : data && Array.isArray((data as any).data)
        ? (data as any).data
        : [];

  const isUnitSelected = (id: number) => selectedUnitIds.includes(id) || selectedUnitId === id;
  const hasSelection = safeData.some((item: ComparisonStat) => isUnitSelected(item.unit_id));

  return (
    <DashboardCard ref={cardRef} id="stats-comparison-card" bare={compact} className={className}>
      {!hideHeader && (
        <DashboardCardHeader
          title="השוואת כוח אדם"
          subtitle={`${unitName} · ${format(selectedDate, "dd/MM/yyyy")}`}
          tags={filterTags.filter((tag) => tag !== unitName)}
          titleAddon={
            <TooltipProvider>
              <Tooltip delayDuration={300}>
                <TooltipTrigger asChild>
                  <button type="button" aria-label="מידע על הכרטיס" className="no-export text-muted-foreground/70 hover:text-foreground cursor-help">
                    <Info className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </TooltipTrigger>
                <TooltipContent className="max-w-[240px] text-right text-xs" dir="rtl">
                  אחוז הזמינים בכל יחידה. לחיצה על יחידה מסננת את הלוח לפיה.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          }
        >
          <div className="no-export flex items-center">
            {canGoBack && onGoBack && (
              <button type="button" onClick={onGoBack} className={cn(dashboardStyles.textButton, dashboardStyles.focusRing)}>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                חזרה
              </button>
            )}
            <button
              type="button"
              onClick={handleDownload}
              title="הורדה כתמונה"
              aria-label="הורדה כתמונה"
              className={cn(dashboardStyles.iconButton, dashboardStyles.focusRing, "hidden sm:flex")}
            >
              <Download className="w-4 h-4" aria-hidden="true" />
            </button>
            <WhatsAppButton
              onClick={handleWhatsAppShare}
              variant="ghost"
              title="שיתוף בוואטסאפ"
              className={cn(dashboardStyles.iconButton, "hidden sm:flex")}
              skipDirectLink={true}
            />
          </div>
        </DashboardCardHeader>
      )}

      {loading && safeData.length === 0 ? (
        <DashboardLoading label="טוען נתונים ארגוניים..." />
      ) : safeData.length === 0 ? (
        <DashboardEmpty icon={Layers} title="אין נתוני השוואה להצגה" />
      ) : (
        <div className="flex-1 flex flex-col px-2 pt-3.5 pb-3.5 sm:px-3 sm:pt-3.5 sm:pb-4 overflow-y-auto no-scrollbar">
          {safeData.map((item: ComparisonStat) => {
            const isEmpty = item.total_count === 0;
            const availability = isEmpty ? 0 : Math.round((item.present_count / item.total_count) * 100);
            const isLow = !isEmpty && availability < LOW_AVAILABILITY;
            const selected = isUnitSelected(item.unit_id);

            return (
              <BarRow
                key={item.unit_id}
                label={
                  <>
                    <span className="truncate">{item.unit_name}</span>
                    {isLow && (
                      <span className="flex items-center text-destructive shrink-0" title="זמינות נמוכה">
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span className="sr-only">זמינות נמוכה</span>
                      </span>
                    )}
                  </>
                }
                detail={isEmpty ? "אין שוטרים" : `${item.present_count} מתוך ${item.total_count}`}
                value={isEmpty ? "–" : `${availability}%`}
                percent={availability}
                selected={selected}
                dimmed={hasSelection && !selected}
                onClick={
                  item.level === "employee"
                    ? () => openProfile(item.unit_id)
                    : onUnitClick
                    ? () => onUnitClick(item.unit_id, item.level)
                    : undefined
                }
              />
            );
          })}
        </div>
      )}
    </DashboardCard>
  );
});
