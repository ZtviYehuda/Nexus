import { motion, AnimatePresence } from "framer-motion";
import { Gift } from "lucide-react";
import { cn } from "@/lib/utils";
import { useEmployeeContext } from "@/context/EmployeeContext";

interface BirthdayEmployee {
  id: number;
  first_name: string;
  last_name: string;
  birth_date?: string;
  day: number;
  month: number;
  /** Date of the birthday inside the shown range (YYYY-MM-DD), sent by the server */
  raw_date?: string;
}

interface BirthdayBannerProps {
  birthdays: BirthdayEmployee[];
  selectedDate?: Date;
  className?: string;
}

const MONTH_LABELS = [
  "ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
  "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר",
];

export function BirthdayBanner({ birthdays, selectedDate, className }: BirthdayBannerProps) {
  const { openProfile, employees } = useEmployeeContext();
  const referenceDate = selectedDate || new Date();

  if (!birthdays || birthdays.length === 0) return null;

  return (
    <AnimatePresence>
      <motion.div
        key="birthday-banner"
        initial={{ opacity: 0, y: -4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.2 }}
        className={cn(
          "w-full rounded-xl bg-card border border-border/70 p-4 flex flex-col gap-3",
          className
        )}
        dir="rtl"
      >
        <div className="flex items-center gap-2">
          <Gift className="w-4 h-4 text-primary" aria-hidden="true" />
          <span className="text-[13px] font-semibold text-foreground">ימי הולדת השבוע</span>
        </div>

        {/* Responsive Grid Layout — wraps naturally, completely visible */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 w-full">
          {[...birthdays]
            // Chronological: the date inside the shown week, year included (sent by the server), then day/month
            .sort((a, b) =>
              a.raw_date && b.raw_date
                ? String(a.raw_date).localeCompare(String(b.raw_date))
                : a.month - b.month || a.day - b.day,
            )
            .map((emp) => {
            const today = new Date(
              referenceDate.getFullYear(),
              referenceDate.getMonth(),
              referenceDate.getDate()
            );
            const isToday =
              emp.day === today.getDate() && emp.month === today.getMonth() + 1;

            const initials = `${emp.first_name?.[0] ?? ""}${emp.last_name?.[0] ?? ""}`;
            const dateLabel = isToday
              ? "היום"
              : `${emp.day} ב${MONTH_LABELS[emp.month - 1]}`;

            return (
              <button
                key={emp.id}
                onClick={() => {
                  if (emp.id === -999) {
                    const realEmp = employees.find(e => e.id !== -999 && e.is_active);
                    if (realEmp) openProfile(realEmp.id);
                  } else {
                    openProfile(emp.id);
                  }
                }}
                className={cn(
                  "flex items-center gap-2 rounded-lg p-2 text-right w-full min-w-0 cursor-pointer transition-colors",
                  isToday ? "bg-primary/10" : "bg-muted/50 hover:bg-muted"
                )}
              >
                <div
                  className={cn(
                    "w-8 h-8 rounded-full flex items-center justify-center text-xs font-medium shrink-0",
                    isToday ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
                  )}
                  aria-hidden="true"
                >
                  {initials}
                </div>

                {/* Name & Date */}
                <div className="flex flex-col items-start leading-snug min-w-0 flex-1">
                  <span className="text-[13px] font-medium text-foreground truncate w-full">
                    {emp.first_name?.split(" ")[0]} {emp.last_name}
                  </span>
                  <span className={cn(
                    "text-xs",
                    isToday ? "text-primary font-medium" : "text-muted-foreground"
                  )}>
                    {dateLabel}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
