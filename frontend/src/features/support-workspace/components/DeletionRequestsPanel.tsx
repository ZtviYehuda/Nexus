import React, { useState } from "react";
import { CheckCircle2, Loader2, Trash2, User, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { extractErrorMessage } from "@/lib/utils";
import { supportApi } from "../api";
import type { DeletionRequestStatus, EmployeeDeletionRequest } from "../types";

const STATUS: Record<DeletionRequestStatus, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  PENDING: { label: "ממתין לאישור", variant: "secondary" },
  APPROVED: { label: "אושר ונמחק", variant: "default" },
  REJECTED: { label: "נדחה", variant: "destructive" },
  CANCELLED: { label: "בוטל ע״י המפקד", variant: "outline" },
};

const formatDate = (value: string | null) => (value ? new Date(value).toLocaleString("he-IL") : "");

/** Commanders' requests to delete an employee: the support team approves (deletes) or rejects. */
export const DeletionRequestsPanel: React.FC<{
  requests: EmployeeDeletionRequest[];
  loading: boolean;
  onChanged: () => void;
}> = ({ requests, loading, onChanged }) => {
  const [selected, setSelected] = useState<EmployeeDeletionRequest | null>(null);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState<"approve" | "reject" | null>(null);

  const open = (request: EmployeeDeletionRequest) => {
    setSelected(request);
    setNote(request.decision_note || "");
  };

  const decide = async (decision: "approve" | "reject") => {
    if (!selected) return;
    setSubmitting(decision);
    try {
      await supportApi.decideDeletionRequest(selected.id, decision, note.trim());
      toast.success(decision === "approve" ? `${selected.employee_name} נמחק מהמערכת` : "הבקשה נדחתה");
      setSelected(null);
      onChanged();
    } catch (e) {
      toast.error(extractErrorMessage(e, "עדכון הבקשה נכשל"));
      onChanged();
    } finally {
      setSubmitting(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2].map((i) => (
          <div key={i} className="h-20 rounded-xl bg-card border border-border/40 animate-pulse" />
        ))}
      </div>
    );
  }

  if (requests.length === 0) {
    return (
      <Card className="p-8 text-center border-dashed border-border/60">
        <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
        <h3 className="text-sm font-bold text-foreground">אין בקשות מחיקה</h3>
        <p className="text-xs text-muted-foreground mt-1">כשמפקד יבקש למחוק שוטר, הבקשה תופיע כאן לאישור.</p>
      </Card>
    );
  }

  const isPending = selected?.status === "PENDING";

  return (
    <>
      <div className="space-y-3">
        {requests.map((r) => {
          const badge = STATUS[r.status] ?? { label: r.status, variant: "outline" as const };
          return (
            <Card
              key={r.id}
              onClick={() => open(r)}
              className="p-4 border-border/40 hover:border-primary/40 transition-colors cursor-pointer bg-card flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Trash2 className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  <span className="font-bold text-sm text-foreground">מחיקת {r.employee_name || "שוטר"}</span>
                  {r.employee_number && (
                    <span className="text-[11px] text-muted-foreground font-mono">{r.employee_number}</span>
                  )}
                  {r.unit_name && (
                    <span className="text-[11px] text-muted-foreground bg-muted/40 px-2 py-0.5 rounded-md font-medium">
                      {r.unit_name}
                    </span>
                  )}
                  <span className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <User className="w-3 h-3" />
                    {r.requester_name}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                  {r.reason ? `סיבה: ${r.reason}` : "לא צוינה סיבה"}
                </p>
              </div>
              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                <span className="text-[11px] text-muted-foreground font-mono">
                  {r.created_at ? new Date(r.created_at).toLocaleDateString("he-IL") : ""}
                </span>
                <Badge variant={badge.variant} className="text-[11px] py-0.5 px-2 font-semibold">
                  {badge.label}
                </Badge>
              </div>
            </Card>
          );
        })}
      </div>

      <Dialog open={!!selected} onOpenChange={(o) => !o && !submitting && setSelected(null)}>
        <DialogContent className="max-w-lg p-5 rounded-2xl" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-base font-bold flex items-center gap-2 text-foreground">
              <Trash2 className="w-4 h-4 text-rose-500" />
              <span>בקשה למחיקת {selected?.employee_name || "שוטר"}</span>
            </DialogTitle>
          </DialogHeader>

          {selected && (
            <div className="space-y-4 text-xs mt-2">
              <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-muted/20">
                <div>
                  <span className="text-muted-foreground">שוטר:</span>
                  <span className="font-semibold text-foreground mr-1.5">
                    {[selected.employee_rank, selected.employee_name].filter(Boolean).join(" ")}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">מספר אישי:</span>
                  <span className="font-mono text-foreground mr-1.5">{selected.employee_number || "—"}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">יחידה:</span>
                  <span className="font-semibold text-foreground mr-1.5">{selected.unit_name || "—"}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">תפקיד:</span>
                  <span className="font-semibold text-foreground mr-1.5">{selected.employee_position || "—"}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">ביקש:</span>
                  <span className="font-semibold text-foreground mr-1.5">{selected.requester_name}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">נשלחה:</span>
                  <span className="font-mono text-foreground mr-1.5">{formatDate(selected.created_at)}</span>
                </div>
              </div>

              <div>
                <label className="font-semibold text-foreground mb-1 block">סיבת המחיקה:</label>
                <div className="p-3 rounded-xl bg-muted/15 border border-border/40 text-foreground whitespace-pre-wrap leading-relaxed">
                  {selected.reason || "המפקד לא ציין סיבה"}
                </div>
              </div>

              {isPending ? (
                <>
                  <div className="px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-300 leading-relaxed">
                    אישור ימחק את השוטר מכל הרשימות במערכת, והמפקד יקבל הודעה.
                  </div>
                  <div>
                    <label htmlFor="deletion-note" className="font-semibold text-foreground mb-1 block">
                      הערה למפקד <span className="text-muted-foreground font-normal">(לא חובה)</span>
                    </label>
                    <Textarea
                      id="deletion-note"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      maxLength={1000}
                      placeholder="תופיע בהודעה שהמפקד יקבל"
                      className="min-h-[70px] text-xs bg-card"
                    />
                  </div>
                </>
              ) : (
                <div className="p-3 rounded-xl bg-muted/20 space-y-1">
                  <div>
                    <span className="text-muted-foreground">סטטוס:</span>
                    <span className="font-semibold text-foreground mr-1.5">{STATUS[selected.status]?.label}</span>
                    {selected.decided_at && (
                      <span className="text-muted-foreground mr-1.5 font-mono">{formatDate(selected.decided_at)}</span>
                    )}
                  </div>
                  {selected.decision_note && (
                    <div>
                      <span className="text-muted-foreground">הערה:</span>
                      <span className="text-foreground mr-1.5">{selected.decision_note}</span>
                    </div>
                  )}
                </div>
              )}

              <DialogFooter className="flex-col sm:flex-row gap-2 pt-2 border-t border-border/40">
                {isPending ? (
                  <>
                    <Button
                      variant="destructive"
                      onClick={() => decide("approve")}
                      disabled={!!submitting}
                      className="w-full sm:flex-1 h-9 gap-1.5"
                    >
                      {submitting === "approve" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                      <span>אשר ומחק</span>
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => decide("reject")}
                      disabled={!!submitting}
                      className="w-full sm:flex-1 h-9 gap-1.5"
                    >
                      {submitting === "reject" ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" />
                      )}
                      <span>דחה בקשה</span>
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" onClick={() => setSelected(null)} className="w-full sm:flex-1 h-9">
                    סגור
                  </Button>
                )}
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

export default DeletionRequestsPanel;
