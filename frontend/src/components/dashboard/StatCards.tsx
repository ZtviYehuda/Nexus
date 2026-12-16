import { CheckCircle2, Clock, Users, UserX } from "lucide-react";
import type { ElementType } from "react";
import { cn } from "@/lib/utils";

/** Small progress ring, drawn in the accent color */
const Ring = ({ percent }: { percent: number }) => {
  const radius = 15;
  const length = 2 * Math.PI * radius;
  return (
    <svg viewBox="0 0 36 36" className="w-9 h-9 sm:w-11 sm:h-11 -rotate-90 shrink-0" aria-hidden="true">
      <circle cx="18" cy="18" r={radius} fill="none" strokeWidth="4" className="stroke-primary/15" />
      <circle
        cx="18"
        cy="18"
        r={radius}
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        strokeDasharray={`${(Math.min(percent, 100) / 100) * length} ${length}`}
        className={cn("stroke-primary transition-[stroke-dasharray] duration-500", percent <= 0 && "opacity-0")}
      />
    </svg>
  );
};

interface StatCardsProps {
  stats: any[];
  totalEmployees: number;
  selectedStatusId?: number | null;
  onCardSelect?: (statusId: number | null, statusName: string, statusColor: string) => void;
}

export const StatCards = ({ 
  stats = [], 
  totalEmployees = 0, 
  selectedStatusId = null, 
  onCardSelect 
}: StatCardsProps) => {
  // Find specific stats
  const notReported = stats.find(s => s.status_name === "לא דווח" || s.status_name === "לא דיווח")?.count || 0;
  
  // Use is_presence flag from database (with fallback to keywords for safety)
  const unavailableCount = stats
    .filter(s => {
      if (s.is_presence !== undefined && s.is_presence !== null) {
        return s.is_presence === false && s.status_name !== "לא דווח" && s.status_id !== null;
      }
      const unavailableKeywords = ["חופשה", "מחלה", "חולה", "מושעה", "גימל", "בלתי מורשה", "נפקד", "לא זמין"];
      return unavailableKeywords.some(kw => s.status_name?.includes(kw));
    })
    .reduce((acc, curr) => acc + (curr.count || 0), 0);
  
  const presentCount = stats
    .filter(s => {
      if (s.is_presence !== undefined && s.is_presence !== null) {
        return s.is_presence === true;
      }
      const presentKeywords = ["נוכח", "משרד", "תגבור", "קורס", "הדרכה", "משימה", "פעיל"];
      return presentKeywords.some(kw => s.status_name?.includes(kw));
    })
    .reduce((acc, curr) => acc + (curr.count || 0), 0);

  const availabilityPct = totalEmployees > 0 
    ? Math.round((presentCount / totalEmployees) * 100) 
    : (totalEmployees === 0 ? 0 : 55);

  const unavailablePct = totalEmployees > 0 ? Math.round((unavailableCount / totalEmployees) * 100) : 0;
  const allReported = totalEmployees > 0 && notReported === 0;

  // colorHex only travels with the selection (details table header); the cards themselves use the accent.
  const cards: {
    id: number;
    label: string;
    value: string | number;
    detail: string;
    colorHex: string;
    icon?: ElementType;
    iconClass?: string;
  }[] = [
    {
      id: -3,
      label: "זמינות מבצעית",
      value: `${availabilityPct}%`,
      detail: totalEmployees > 0 ? `${presentCount}/${totalEmployees}` : "אין נתונים",
      colorHex: "#10b981",
    },
    {
      id: -4,
      label: "סה\"כ שוטרים",
      value: totalEmployees,
      detail: "במצבה",
      colorHex: "#6366f1",
      icon: Users,
    },
    {
      id: -2,
      label: "לא זמינים",
      value: unavailableCount,
      detail: totalEmployees > 0 ? `${unavailablePct}% מהמצבה` : "אין נתונים",
      colorHex: "#f59e0b",
      icon: UserX,
    },
    {
      id: -1,
      label: "טרם דיווחו",
      value: notReported,
      detail: totalEmployees === 0 ? "אין נתונים" : allReported ? "כולם דיווחו" : "ממתינים",
      colorHex: allReported ? "#10b981" : "#3b82f6",
      icon: allReported ? CheckCircle2 : Clock,
      iconClass: allReported
        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
        : notReported > 0
        ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
        : undefined,
    },
  ];

  return (
    <div id="stats-grid" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
      {cards.map(({ id, label, value, detail, colorHex, icon: Icon, iconClass }) => {
        const isActive = selectedStatusId === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onCardSelect?.(isActive ? null : id, label, colorHex)}
            className={cn(
              "flex items-center gap-2.5 sm:gap-4 min-w-0 rounded-xl border px-3 py-2.5 sm:px-5 sm:py-[18px] text-right cursor-pointer select-none transition-colors",
              "outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
              isActive ? "bg-primary/[0.08]" : "bg-card hover:bg-muted/50",
            )}
          >
            {Icon ? (
              <span className={cn("w-9 h-9 sm:w-11 sm:h-11 rounded-lg sm:rounded-xl flex items-center justify-center shrink-0", iconClass ?? "bg-primary/10 text-primary")}>
                <Icon className="w-[18px] h-[18px] sm:w-5 sm:h-5" strokeWidth={1.9} aria-hidden="true" />
              </span>
            ) : (
              <Ring percent={availabilityPct} />
            )}
            <span className="flex-1 min-w-0">
              <span className={cn("block text-xs leading-4 truncate", isActive ? "text-primary font-medium" : "text-muted-foreground")}>{label}</span>
              <span className="mt-0.5 sm:mt-1 flex items-baseline gap-2 min-w-0">
                <span className="text-xl font-semibold tabular-nums text-foreground leading-6">{value}</span>
                <span className="text-[11px] sm:text-xs text-muted-foreground tabular-nums truncate">{detail}</span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
};
