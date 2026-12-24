import { useEffect, useState } from "react";
import { Compass, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const START_EVENT = "start-system-tour";
const offerKey = (userId: string | number) => `nexus_tour_offer_seen_${userId}`;

/** Starts the full guided tour (handled by GlobalAiSupport). */
// eslint-disable-next-line react-refresh/only-export-components
export const startSystemTour = () => window.dispatchEvent(new Event(START_EVENT));
// eslint-disable-next-line react-refresh/only-export-components
export const SYSTEM_TOUR_EVENT = START_EVENT;

/**
 * A small card offering the guided tour on the user's first login to the system only;
 * afterwards the tour is available from Settings › התראות.
 */
export function TourWelcomeCard({ userId, firstLogin, disabled }: { userId?: string | number; firstLogin?: boolean; disabled?: boolean }) {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!userId || !firstLogin || disabled) return;
    if (localStorage.getItem(offerKey(userId)) || localStorage.getItem("active_tour_index")) return;
    const t = setTimeout(() => setShow(true), 1500);
    return () => clearTimeout(t);
  }, [userId, firstLogin, disabled]);

  if (!show || !userId) return null;

  const close = () => {
    localStorage.setItem(offerKey(userId), "1");
    setShow(false);
  };

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-label="סיור מודרך במערכת"
      className="fixed z-[90] left-4 right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] sm:right-auto sm:left-6 sm:bottom-6 sm:w-[360px] animate-in fade-in slide-in-from-bottom-4 duration-300"
    >
      <div className="relative overflow-hidden rounded-2xl border border-border/60 bg-card shadow-[0_18px_50px_-12px_rgba(15,23,42,0.35)]">
        <div className="h-1 bg-gradient-to-l from-primary via-primary/60 to-primary" />
        <button
          type="button"
          onClick={close}
          aria-label="סגירה"
          className="absolute top-3 left-3 size-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
        <div className="p-4 pt-3.5">
          <div className="flex items-start gap-3">
            <div className="size-10 shrink-0 rounded-xl bg-primary/10 text-primary flex items-center justify-center">
              <Compass className="size-5" />
            </div>
            <div className="min-w-0 pl-6">
              <p className="text-sm font-bold text-foreground">ברוכים הבאים ל-Nexus</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                סיור מודרך קצר יעבור איתכם על כל חלקי המערכת, צעד אחר צעד, ויסביר מה כל דבר עושה.
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-center gap-2">
            <Button
              size="sm"
              className="h-9 flex-1 gap-1.5"
              onClick={() => {
                close();
                startSystemTour();
              }}
            >
              <Compass className="size-4" />
              התחלת סיור
            </Button>
            <Button size="sm" variant="ghost" className="h-9" onClick={close}>
              לא עכשיו
            </Button>
          </div>
          <p className="mt-2.5 text-[11px] text-muted-foreground">
            אפשר להתחיל את הסיור גם מאוחר יותר, בהגדרות › התראות.
          </p>
        </div>
      </div>
    </div>
  );
}
