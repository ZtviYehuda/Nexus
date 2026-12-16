import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, QrCode, RefreshCw, Save, Timer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { whatsappApi, type GatewayStatus } from "./whatsappShared";

type Phase = "choose" | "pairing" | "expired" | "offline";

const MODES = [
  {
    persist: false,
    icon: Timer,
    title: "לחיבור הזה בלבד",
    text: "הוואטסאפ יתנתק כשתסיים לשלוח, או אחרי 20 דקות ללא שימוש. בפעם הבאה תסרוק שוב.",
  },
  {
    persist: true,
    icon: Save,
    title: "שמור את החיבור",
    text: "המערכת תזכור את הוואטסאפ שלך ולא תצטרך לסרוק בפעם הבאה. אפשר לנתק בכל רגע.",
  },
];

/** Links the commander's own WhatsApp by QR, once or saved for next time. */
export function WhatsAppConnectDialog({
  open,
  onOpenChange,
  onConnected,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConnected: (status: GatewayStatus) => void;
}) {
  const [phase, setPhase] = useState<Phase>("choose");
  const [persist, setPersist] = useState(false);
  const [status, setStatus] = useState<GatewayStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const sawQr = useRef(false);
  const connected = useRef(false);
  const callbacks = useRef({ onConnected, onOpenChange });
  useEffect(() => {
    callbacks.current = { onConnected, onOpenChange };
  });

  const start = async () => {
    setStarting(true);
    sawQr.current = false;
    const result = await whatsappApi.connect(persist).catch(() => ({ ok: false, error: undefined }));
    setStarting(false);
    if (!result.ok) {
      setPhase("offline");
      return;
    }
    setStatus(null);
    setPhase("pairing");
  };

  // While pairing, follow the session until the phone scans the code
  useEffect(() => {
    if (!open || phase !== "pairing") return;
    let alive = true;
    const poll = async () => {
      const s = await whatsappApi.status().catch(() => null);
      if (!alive || !s) return;
      setStatus(s);
      if (s.qr) sawQr.current = true;
      if (s.status === "connected") {
        connected.current = true;
        toast.success(`הוואטסאפ חובר${s.user?.id ? ` (${s.user.id})` : ""}`);
        callbacks.current.onConnected(s);
        callbacks.current.onOpenChange(false);
        setPhase("choose");
      } else if (s.gateway_offline) {
        setPhase("offline");
      } else if (s.status === "disconnected" && sawQr.current) {
        setPhase("expired");
      }
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [open, phase]);

  const close = (next: boolean) => {
    if (!next) {
      // Closed before scanning: drop the half-made session
      if (phase === "pairing" && !connected.current) whatsappApi.logout().catch(() => {});
      setPhase("choose");
      setStatus(null);
      connected.current = false;
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md p-6 rounded-2xl" dir="rtl">
        <DialogHeader className="text-right space-y-1">
          <DialogTitle className="text-base font-bold flex items-center gap-2">
            <QrCode className="w-4 h-4 text-emerald-600" />
            חיבור הוואטסאפ שלך
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            ההודעות יישלחו מהוואטסאפ האישי שלך, באופן אוטומטי
          </DialogDescription>
        </DialogHeader>

        {phase === "choose" && (
          <div className="space-y-2.5 py-1" role="radiogroup" aria-label="איך לשמור את החיבור">
            {MODES.map((m) => {
              const selected = persist === m.persist;
              return (
                <button
                  key={String(m.persist)}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setPersist(m.persist)}
                  className={cn(
                    "w-full text-right flex items-start gap-3 p-3.5 rounded-xl border transition-colors",
                    selected
                      ? "border-primary/40 bg-primary/5"
                      : "border-border/60 bg-card hover:bg-accent/60",
                  )}
                >
                  <div
                    className={cn(
                      "mt-0.5 w-4 h-4 rounded-full border-2 shrink-0 flex items-center justify-center",
                      selected ? "border-primary" : "border-muted-foreground/40",
                    )}
                  >
                    {selected && <div className="w-2 h-2 rounded-full bg-primary" />}
                  </div>
                  <div className="space-y-0.5 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <m.icon className="w-3.5 h-3.5 text-primary" />
                      {m.title}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">{m.text}</p>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {phase === "pairing" && (
          <div className="flex flex-col items-center gap-3 py-1">
            <div className="p-3 bg-white rounded-xl border w-56 h-56 flex items-center justify-center">
              {status?.qr ? (
                <img src={status.qr} alt="קוד QR לחיבור וואטסאפ" className="w-full h-full object-contain" />
              ) : (
                <div className="flex flex-col items-center gap-2 text-muted-foreground">
                  <Loader2 className="w-6 h-6 animate-spin text-primary" />
                  <span className="text-xs">{status?.status === "connecting" && !status.qr ? "מתחבר..." : "מכין קוד..."}</span>
                </div>
              )}
            </div>
            <ol className="text-xs text-foreground space-y-1 list-decimal pr-5 self-stretch leading-relaxed">
              <li>פתח את וואטסאפ בטלפון</li>
              <li>
                היכנס ל<b>הגדרות</b> ← <b>מכשירים מקושרים</b> ← <b>קישור מכשיר</b>
              </li>
              <li>כוון את המצלמה לקוד</li>
            </ol>
            <p className="text-[11px] text-muted-foreground self-stretch">
              {persist ? "החיבור יישמר לפעם הבאה." : "החיבור לשליחה הזו בלבד."} הקוד בתוקף ל־3 דקות.
            </p>
          </div>
        )}

        {phase === "expired" && (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <AlertCircle className="w-8 h-8 text-amber-500" />
            <p className="text-sm font-semibold text-foreground">תוקף הקוד פג</p>
            <p className="text-xs text-muted-foreground">אפשר ליצור קוד חדש ולסרוק שוב.</p>
          </div>
        )}

        {phase === "offline" && (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <AlertCircle className="w-8 h-8 text-destructive" />
            <p className="text-sm font-semibold text-foreground">שירות הוואטסאפ אינו זמין</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              השירות שמחבר את המערכת לוואטסאפ לא פועל כרגע. אפשר עדיין לשלוח בדרך הרגילה, דרך הקישורים.
            </p>
          </div>
        )}

        <DialogFooter className="flex flex-col-reverse sm:flex-row gap-2 pt-1">
          <Button variant="outline" onClick={() => close(false)} className="h-10 w-full sm:flex-1">
            {phase === "pairing" ? "ביטול" : "סגור"}
          </Button>
          {phase === "choose" && (
            <Button onClick={start} disabled={starting} className="h-10 w-full sm:flex-1 gap-1.5">
              {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <QrCode className="w-4 h-4" />}
              הצג קוד לסריקה
            </Button>
          )}
          {(phase === "expired" || phase === "offline") && (
            <Button onClick={start} disabled={starting} className="h-10 w-full sm:flex-1 gap-1.5">
              {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              {phase === "expired" ? "צור קוד חדש" : "נסה שוב"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Small status row: connected (with how it is kept) or a button to scan. */
export function WhatsAppConnectionBar({
  status,
  onScan,
  onDisconnect,
  className,
}: {
  status: GatewayStatus | null;
  onScan: () => void;
  onDisconnect: () => void;
  className?: string;
}) {
  const isConnected = status?.status === "connected";
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2 px-3 py-2 rounded-xl border",
        isConnected ? "border-emerald-500/30 bg-emerald-500/5" : "border-border/60 bg-card",
        className,
      )}
    >
      <div className="flex items-center gap-2 min-w-0 text-xs">
        {isConnected ? (
          <>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold text-foreground truncate">
              הוואטסאפ שלך מחובר{status?.user?.id ? ` · ${status.user.id}` : ""}
            </span>
            <span className="text-muted-foreground shrink-0">{status?.persist ? "(שמור)" : "(לשליחה הזו)"}</span>
          </>
        ) : (
          <>
            <QrCode className="w-4 h-4 text-muted-foreground shrink-0" />
            <span className="text-muted-foreground truncate">חבר את הוואטסאפ שלך לשליחה אוטומטית</span>
          </>
        )}
      </div>
      {isConnected ? (
        <Button variant="outline" size="sm" onClick={onDisconnect} className="h-8 px-3 shrink-0">
          נתק
        </Button>
      ) : (
        <Button variant="outline" size="sm" onClick={onScan} className="h-8 px-3 gap-1.5 shrink-0">
          <QrCode className="w-3.5 h-3.5" />
          סריקת QR
        </Button>
      )}
    </div>
  );
}
