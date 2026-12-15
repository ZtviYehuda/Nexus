import { useState } from "react";
import { Clock, Loader2, ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export interface DeletionRequest {
  id: string;
  employee_id: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED";
  created_at: string | null;
}

/**
 * Deleting an employee.
 * - "request": a commander sends the request to the support team; nothing is deleted yet.
 * - "pending": a request is already waiting; the commander may withdraw it.
 * - "direct": the support team deletes immediately.
 */
export function DeletionRequestDialog({
  open,
  onOpenChange,
  employeeName,
  mode,
  pending,
  loading,
  onSubmit,
  onWithdraw,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employeeName: string;
  mode: "request" | "pending" | "direct";
  pending: DeletionRequest | null;
  loading: boolean;
  onSubmit: (reason: string) => void;
  onWithdraw: () => void;
}) {
  const [reason, setReason] = useState("");

  const sentAt = pending?.created_at
    ? new Date(pending.created_at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })
    : "";

  return (
    <Dialog open={open} onOpenChange={(next) => !loading && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md p-6 rounded-2xl" dir="rtl">
        <DialogHeader className="text-right space-y-2">
          <div className="flex items-center gap-3">
            <div
              className={
                mode === "pending"
                  ? "w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 flex items-center justify-center shrink-0"
                  : "w-10 h-10 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 flex items-center justify-center shrink-0"
              }
            >
              {mode === "pending" ? <Clock className="w-5 h-5" /> : <Trash2 className="w-5 h-5" />}
            </div>
            <div className="space-y-0.5">
              <DialogTitle className="text-base font-bold text-foreground">
                {mode === "pending"
                  ? "בקשת המחיקה ממתינה לאישור"
                  : mode === "direct"
                    ? `מחיקת ${employeeName}`
                    : `בקשה למחיקת ${employeeName}`}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                {mode === "pending"
                  ? `נשלחה לצוות התמיכה${sentAt ? ` ב־${sentAt}` : ""}`
                  : mode === "direct"
                    ? "השוטר יימחק מכל הרשימות במערכת"
                    : "הבקשה תישלח לאישור צוות התמיכה"}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {mode === "request" && (
          <div className="space-y-3 py-1">
            <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-xl bg-muted/40 border border-border/60 text-xs text-foreground leading-relaxed">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-primary" />
              <span>
                {employeeName} יישאר ברשימות עד שצוות התמיכה יאשר את הבקשה. אחרי האישור הוא יימחק מהרשימות שלך,
                ותקבל על כך הודעה.
              </span>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="deletion-reason" className="text-xs font-semibold text-foreground">
                סיבת המחיקה <span className="text-muted-foreground font-normal">(לא חובה)</span>
              </label>
              <Textarea
                id="deletion-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
                placeholder="למשל: השתחרר, עבר יחידה, נוצר בטעות"
                className="min-h-[80px] text-xs"
              />
            </div>
          </div>
        )}

        {mode === "pending" && (
          <div className="space-y-2 py-1 text-xs">
            <p className="text-foreground leading-relaxed">
              {employeeName} יימחק מהרשימות ברגע שצוות התמיכה יאשר. אפשר לבטל את הבקשה כל עוד היא לא טופלה.
            </p>
            {pending?.reason && (
              <div className="px-3.5 py-2.5 rounded-xl bg-muted/40 border border-border/60">
                <span className="text-muted-foreground">סיבה: </span>
                <span className="text-foreground">{pending.reason}</span>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="flex flex-col-reverse sm:flex-row gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
            className="h-10 w-full sm:flex-1"
          >
            {mode === "pending" ? "סגור" : "ביטול"}
          </Button>
          {mode === "pending" ? (
            <Button
              type="button"
              variant="outline"
              onClick={onWithdraw}
              disabled={loading}
              className="h-10 w-full sm:flex-1 gap-1.5"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              בטל את הבקשה
            </Button>
          ) : (
            <Button
              type="button"
              variant="destructive"
              onClick={() => onSubmit(reason.trim())}
              disabled={loading}
              className="h-10 w-full sm:flex-1 gap-1.5"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              {mode === "direct" ? "מחק" : "שלח לאישור"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
