import {
  forwardRef,
  useImperativeHandle,
  useState,
  useMemo,
  useRef,
} from "react";
import { Gift } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { cn } from "@/lib/utils";
import { BirthdayGreetingsModal } from "./BirthdayGreetingsModal";
import { WhatsAppButton } from "@/components/common/WhatsAppButton";
import { toPng } from "html-to-image";
import { toast } from "sonner";
import { format } from "date-fns";
import { useEmployeeContext } from "@/context/EmployeeContext";
import { DashboardCard, DashboardCardHeader, DashboardEmpty, dashboardStyles } from "./DashboardCard";

interface BirthdayEmployee {
  id: number;
  first_name: string;
  last_name: string;
  birth_date: string;
  phone_number?: string;
  day: number;
  month: number;
  /** Date of the birthday inside the shown range (YYYY-MM-DD), sent by the server */
  raw_date?: string;
  day_of_week?: string;
  date?: string;
}

interface BirthdaysCardProps {
  id?: string;
  birthdays: BirthdayEmployee[];
  selectedDate?: Date;
  loading?: boolean;
  unitName?: string;
  className?: string;
  filterTags?: string[];
  hideHeader?: boolean;
  compact?: boolean;
}

const MONTH_LABELS = [
  "ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני",
  "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר",
];


const getEmpDay = (emp: any): number | null => {
  if (emp?.day) return Number(emp.day);
  if (emp?.raw_date) {
    const d = new Date(emp.raw_date);
    if (!isNaN(d.getTime())) return d.getDate();
  }
  if (emp?.date && typeof emp.date === "string" && emp.date.includes("/")) {
    const d = Number(emp.date.split("/")[0]);
    if (!isNaN(d)) return d;
  }
  return null;
};

const getEmpMonth = (emp: any): number | null => {
  if (emp?.month) return Number(emp.month);
  if (emp?.raw_date) {
    const d = new Date(emp.raw_date);
    if (!isNaN(d.getTime())) return d.getMonth() + 1;
  }
  if (emp?.date && typeof emp.date === "string" && emp.date.includes("/")) {
    const m = Number(emp.date.split("/")[1]);
    if (!isNaN(m)) return m;
  }
  return null;
};

export const BirthdaysCard = forwardRef(
  function BirthdaysCard(
    { id, birthdays, selectedDate, className, filterTags = [], hideHeader = false, compact = false }: BirthdaysCardProps,
    ref: any
  ) {
    const { openProfile } = useEmployeeContext();
    const cardRef = useRef<HTMLDivElement>(null);
    const [isGreetingsModalOpen, setIsGreetingsModalOpen] = useState(false);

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
        link.download = `חוגגי_ימי_הולדת_${format(referenceDate, "yyyy-MM-dd")}.png`;
        link.href = dataUrl;
        link.click();
        toast.success("התמונה הורדה בהצלחה!");
      } catch (err) {
        console.error("Failed to download image", err);
        toast.error("שגיאה בהורדת התמונה");
      }
    };

    useImperativeHandle(ref, () => ({
      share: handleSendWhatsApp,
      download: handleDownload,
    }));

    const referenceDate = selectedDate || new Date();

    // Sort birthdays chronologically from referenceDate
    const sortedBirthdays = useMemo(() => {
      if (!birthdays || !birthdays.length) return [];
      const today = new Date(
        referenceDate.getFullYear(),
        referenceDate.getMonth(),
        referenceDate.getDate()
      );

      return [...birthdays].sort((a, b) => {
        // The server sends the birthday's date inside the shown range, year included: most reliable order
        if (a.raw_date && b.raw_date) return String(a.raw_date).localeCompare(String(b.raw_date));
        const aDay = getEmpDay(a) || 1;
        const aMonth = getEmpMonth(a) || 1;
        const bDay = getEmpDay(b) || 1;
        const bMonth = getEmpMonth(b) || 1;
        const aDate = new Date(today.getFullYear(), aMonth - 1, aDay);
        const bDate = new Date(today.getFullYear(), bMonth - 1, bDay);
        if (aDate < today && aMonth === 1 && today.getMonth() === 11) {
          aDate.setFullYear(today.getFullYear() + 1);
        }
        if (bDate < today && bMonth === 1 && today.getMonth() === 11) {
          bDate.setFullYear(today.getFullYear() + 1);
        }
        return aDate.getTime() - bDate.getTime();
      });
    }, [birthdays, referenceDate]);

    const handleSendWhatsApp = () => {
      if (!birthdays.length) return;

      const title = `ימי הולדת השבוע (${birthdays.length})`;
      const list = birthdays
        .map((emp) => {
          const dateStr = `${emp.day} ב${MONTH_LABELS[emp.month - 1]}`;
          const cleanPhone = emp.phone_number ? emp.phone_number.replace(/\D/g, "") : "";
          const phoneStr = cleanPhone ? ` (${cleanPhone})` : "";
          return `- ${emp.first_name} ${emp.last_name} | ${dateStr}${phoneStr}`;
        })
        .join("\n");

      const message = `*${title}*\n\n${list}`;
      window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`, "_blank");
    };

    return (
      <>
        <DashboardCard ref={cardRef} id={id || "birthdays-card"} bare={compact} className={className}>
          {!hideHeader && (
            <DashboardCardHeader
              title="ימי הולדת"
              subtitle={birthdays.length > 0 ? `${birthdays.length} חוגגים השבוע` : "חוגגים השבוע"}
              tags={filterTags}
            >
              {birthdays.length > 0 && (
                <div className="no-export flex items-center">
                  <button
                    type="button"
                    onClick={() => setIsGreetingsModalOpen(true)}
                    title="שליחת ברכה"
                    aria-label="שליחת ברכה"
                    className={cn(dashboardStyles.iconButton, dashboardStyles.focusRing, "hidden sm:flex")}
                  >
                    <Gift className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <WhatsAppButton
                    onClick={handleSendWhatsApp}
                    variant="ghost"
                    className={dashboardStyles.iconButton}
                    skipDirectLink={true}
                    title="שיתוף הרשימה בוואטסאפ"
                  />
                </div>
              )}
            </DashboardCardHeader>
          )}

            {sortedBirthdays.length === 0 ? (
              <DashboardEmpty icon={Gift} title="אין ימי הולדת השבוע" description="החוגגים הבאים יופיעו כאן" />
            ) : (
              <ul className="flex-1 flex flex-col px-2 pt-2 pb-2 sm:px-3 sm:pt-3 sm:pb-4 overflow-y-auto no-scrollbar">
                {sortedBirthdays.map((employee) => {
                  const today = new Date(
                    referenceDate.getFullYear(),
                    referenceDate.getMonth(),
                    referenceDate.getDate()
                  );
                  const empDay = getEmpDay(employee);
                  const empMonth = getEmpMonth(employee);
                  const isToday =
                    empDay === today.getDate() &&
                    empMonth === today.getMonth() + 1;

                  const isTomorrow =
                    !isToday &&
                    (() => {
                      const tomorrow = new Date(today);
                      tomorrow.setDate(today.getDate() + 1);
                      return (
                        empDay === tomorrow.getDate() &&
                        empMonth === tomorrow.getMonth() + 1
                      );
                    })();

                  const bdayDate = (empDay && empMonth) ? new Date(
                    referenceDate.getFullYear(),
                    empMonth - 1,
                    empDay
                  ) : null;
                  const dayOfWeek = employee.day_of_week
                    ? (employee.day_of_week.startsWith("יום ") ? employee.day_of_week : `יום ${employee.day_of_week}`)
                    : (bdayDate && !isNaN(bdayDate.getTime()) ? bdayDate.toLocaleDateString("he-IL", {
                        weekday: "long",
                      }) : "");
                  const dateText = (empDay && empMonth)
                    ? `${empDay} ב${MONTH_LABELS[empMonth - 1]}`
                    : (employee.date || "");

                  const initials = `${employee.first_name?.[0] || ""}${employee.last_name?.[0] || ""}`;

                  const cleanPhone = employee.phone_number
                    ? employee.phone_number.replace(/\D/g, "")
                    : "";
                  const waNumber = cleanPhone.startsWith("0")
                    ? "972" + cleanPhone.slice(1)
                    : cleanPhone;
                  const personalMsg = encodeURIComponent(
                    `מזל טוב ${employee.first_name}! 🎂 מאחל/ת לך יום הולדת שמח, בריאות, אושר והצלחה! 🎉`
                  );
                  const personalWaUrl = waNumber
                    ? `https://wa.me/${waNumber}?text=${personalMsg}`
                    : null;

                  const when = isToday ? "היום" : isTomorrow ? "מחר" : dayOfWeek;

                  return (
                    <li key={employee.id} className="flex items-center gap-1 rounded-lg pl-1 hover:bg-muted/60 transition-colors">
                      <button
                        type="button"
                        onClick={() => openProfile(employee.id)}
                        className={cn("flex-1 min-w-0 flex items-center gap-2.5 sm:gap-3 px-2 py-1.5 sm:py-2.5 rounded-lg text-right cursor-pointer", dashboardStyles.focusRing)}
                      >
                        <span
                          className={cn(
                            "w-8 h-8 rounded-full flex items-center justify-center text-xs font-medium shrink-0",
                            isToday ? "bg-primary text-primary-foreground" : "bg-primary/10 text-primary",
                          )}
                          aria-hidden="true"
                        >
                          {initials}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[13px] leading-[18px] font-medium text-foreground truncate">
                            {employee.first_name} {employee.last_name}
                          </span>
                          <span className="block text-xs text-muted-foreground truncate">{dateText}</span>
                        </span>
                        {when && (
                          <span className={cn("text-xs shrink-0", isToday ? "font-semibold text-primary" : "text-muted-foreground")}>
                            {when}
                          </span>
                        )}
                      </button>
                      {personalWaUrl && (
                        <a
                          href={personalWaUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`שליחת ברכה בוואטסאפ ל${employee.first_name}`}
                          aria-label={`שליחת ברכה בוואטסאפ ל${employee.first_name}`}
                          className={cn(dashboardStyles.iconButton, dashboardStyles.focusRing, "no-export hover:bg-card")}
                        >
                          <FaWhatsapp className="w-4 h-4" aria-hidden="true" />
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
        </DashboardCard>

        {!hideHeader && !compact && isGreetingsModalOpen && (
          <BirthdayGreetingsModal
            open={isGreetingsModalOpen}
            onOpenChange={setIsGreetingsModalOpen}
            weeklyBirthdays={birthdays}
          />
        )}
      </>
    );
  },
);
