import { useState } from "react";
import { Check, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAvailability } from "@/lib/availability";

/** Lets each user choose which statuses count as operational availability on their dashboard. */
export function AvailabilitySettings() {
  const { statusTypes, loaded, selected, isDefault, defaultSelection, save } = useAvailability();
  // Unsaved edits; null shows the saved choice
  const [edited, setEdited] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const draft = edited ?? selected;

  const toggle = (name: string) =>
    setEdited(draft.includes(name) ? draft.filter((n) => n !== name) : [...draft, name]);

  const sameAs = (a: string[], b: string[]) => a.length === b.length && a.every((n) => b.includes(n));
  const hasChanges = !sameAs(draft, selected);

  const handleSave = async (names: string[] | null) => {
    setSaving(true);
    const ok = await save(names);
    setSaving(false);
    if (ok) setEdited(null);
    if (ok) toast.success("ההגדרה נשמרה");
    else toast.error("שמירת ההגדרה נכשלה, נסה שוב");
  };

  return (
    <section className="flex flex-col gap-2 sm:gap-4" aria-labelledby="availability-settings-title">
      <div className="flex items-center gap-2 px-1">
        <ShieldCheck className="w-4 h-4 text-primary" aria-hidden="true" />
        <h3 id="availability-settings-title" className="text-sm font-black text-foreground tracking-tight">
          זמינות מבצעית
        </h3>
      </div>
      <div className="bg-card/40 backdrop-blur-xl rounded-2xl sm:rounded-[2rem] border border-border/40 p-4 sm:p-6 space-y-4">
        <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
          בחר אילו סטטוסים נחשבים אצלך כזמינים. הבחירה קובעת את "זמינות מבצעית" ו"לא זמינים" בלוח הבקרה, ונשמרת
          לחשבון שלך בכל מכשיר.
        </p>

        {!loaded ? (
          <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground py-4">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            טוען סטטוסים…
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="group" aria-label="סטטוסים שנחשבים זמינות">
            {statusTypes.map((type) => {
              const checked = draft.includes(type.name);
              return (
                <button
                  key={type.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() => toggle(type.name)}
                  className={cn(
                    "flex items-center gap-2 h-11 px-3 rounded-xl border text-sm text-right transition-colors cursor-pointer",
                    "outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                    checked
                      ? "border-primary/40 bg-primary/5 text-foreground font-semibold"
                      : "border-border/60 bg-background/50 text-muted-foreground hover:bg-muted/40",
                  )}
                >
                  <span
                    className={cn(
                      "w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0",
                      checked ? "bg-primary border-primary text-primary-foreground" : "border-border",
                    )}
                    aria-hidden="true"
                  >
                    {checked && <Check className="w-3 h-3" strokeWidth={3} />}
                  </span>
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: type.color }} aria-hidden="true" />
                  <span className="truncate">{type.name}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button onClick={() => handleSave(draft)} disabled={!hasChanges || saving || !loaded} className="h-10 gap-2">
            {saving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            שמור
          </Button>
          {!isDefault && (
            <Button
              variant="ghost"
              onClick={() => handleSave(null)}
              disabled={saving}
              className="h-10 gap-2 text-muted-foreground"
              title={`ברירת המחדל: ${defaultSelection.join(", ")}`}
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              חזרה לברירת המחדל
            </Button>
          )}
          {draft.length === 0 && (
            <span className="text-xs text-amber-600 dark:text-amber-400">לא נבחר אף סטטוס: הזמינות תהיה 0%</span>
          )}
        </div>
      </div>
    </section>
  );
}
