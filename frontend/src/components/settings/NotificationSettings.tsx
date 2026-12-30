import {
  Clock,
  AlertCircle,
  Users,
  ArrowRightLeft,
  Bell,
  BellRing,
  Smartphone,
  CheckCircle2,
  Loader2,
  Info,
  Save,
} from "lucide-react";
import apiClient from "@/config/api.client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Compass } from "lucide-react";
import { startSystemTour } from "@/components/common/TourWelcomeCard";
import { Switch } from "@/components/ui/switch";
import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  getNotificationPermission,
  isIOSDevice,
  isStandaloneMode,
  requestAndEnableDeviceNotifications,
  sendTestDeviceNotification,
  type NotificationPermissionState,
} from "@/lib/pushNotifications";

interface NotificationSettingsProps {
  user: any;
  formData: any;
  setFormData: (data: any) => void;
  systemSettings: any;
  updateSystemSetting: (key: string, value: any) => void;
}

export function NotificationSettings({
  user,
  formData,
  setFormData,
  systemSettings,
  updateSystemSetting,
}: NotificationSettingsProps) {
  const [localDeadline, setLocalDeadline] = useState(
    systemSettings.morning_report_deadline || "09:00",
  );

  useEffect(() => {
    if (systemSettings.morning_report_deadline) {
      setLocalDeadline(systemSettings.morning_report_deadline);
    }
  }, [systemSettings.morning_report_deadline]);

  const hasChanges = localDeadline !== systemSettings.morning_report_deadline;

  const [permState, setPermState] = useState<NotificationPermissionState>(() =>
    getNotificationPermission(),
  );
  const [isTestingPush, setIsTestingPush] = useState(false);

  // Each switch is saved at once; there is no separate save button on this tab
  const setToggle = async (key: string, value: boolean) => {
    setFormData({ ...formData, [key]: value });
    try {
      await apiClient.put("/auth/update-profile", { [key]: value });
    } catch {
      setFormData({ ...formData, [key]: !value });
      toast.error("שמירת ההגדרה נכשלה");
    }
  };

  const handleEnablePush = async () => {
    setIsTestingPush(true);
    try {
      const res = await requestAndEnableDeviceNotifications();
      setPermState(res.permission);
      if (res.permission === "granted") {
        const test = await sendTestDeviceNotification();
        if (test.pushSent > 0) toast.success("ההתראות אושרו! התראת בדיקה נשלחה מהשרת למכשיר.");
        else toast.warning("ההתראות אושרו, אך השרת לא הצליח לשלוח למכשיר. ההתראות יופיעו רק כשהאפליקציה פתוחה.");
      } else if (res.permission === "denied") {
        toast.error("התראות נחסמו בהגדרות הדפדפן. יש לאשרן בהגדרות האתר.");
      } else {
        toast.info("לא אושרו התראות.");
      }
    } finally {
      setIsTestingPush(false);
    }
  };

  const handleSendTestPush = async () => {
    setIsTestingPush(true);
    try {
      const res = await sendTestDeviceNotification();
      if (res.pushSent > 0) {
        toast.success("התראת בדיקה נשלחה מהשרת למכשיר שלך!");
      } else if (res.displayedLocally) {
        toast.warning("המכשיר מציג התראות, אך השרת לא הצליח לשלוח אליו. כשהאפליקציה סגורה לא יגיעו התראות.");
      } else {
        toast.error("לא ניתן להציג התראה במכשיר. בדוק הרשאות בדפדפן.");
      }
    } finally {
      setIsTestingPush(false);
    }
  };

  // Calculate active notifications
  const activeCount = [
    formData.notif_sick_leave,
    formData.notif_transfers,
    formData.notif_morning_report,
  ].filter(Boolean).length;

  return (
    <div className="w-full pb-16 lg:pb-0">
      <div className="grid grid-cols-12 gap-5 lg:gap-6">
        {/* RIGHT SIDE - Main Notifications */}
        <div className="col-span-12 lg:col-span-8 space-y-5">
          {/* Device / Mobile Push Notifications Card */}
          <SectionCard
            icon={Smartphone}
            title="התראות למכשיר הנייד ולדפדפן (Push)"
            badge={
              permState === "granted" ? (
                <span className="inline-flex items-center gap-1 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 px-2.5 py-0.5 rounded-full text-[10px] font-black">
                  <CheckCircle2 className="w-3 h-3" />
                  פעיל ומאושר
                </span>
              ) : permState === "denied" ? (
                <span className="inline-flex items-center gap-1 bg-destructive/10 text-destructive border border-destructive/20 px-2.5 py-0.5 rounded-full text-[10px] font-black">
                  חסום בהגדרות
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 px-2.5 py-0.5 rounded-full text-[10px] font-black">
                  ממתין לאישור
                </span>
              )
            }
          >
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-3 sm:p-4 rounded-xl border border-border/50 bg-background/60">
              <div className="flex items-start gap-3 text-right">
                <div className="p-2.5 rounded-xl bg-primary/10 text-primary shrink-0">
                  <BellRing className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h4 className="font-black text-xs sm:text-sm text-foreground">
                    קבלת התראות קופצות במכשיר
                  </h4>
                  <p className="text-[11px] sm:text-xs text-muted-foreground font-medium leading-relaxed max-w-md">
                    {permState === "unsupported"
                      ? isIOSDevice() && !isStandaloneMode()
                        ? "במכשירי iPhone יש להוסיף קודם את האפליקציה למסך הבית (כפתור שיתוף ← הוסף למסך הבית) ולפתוח אותה משם כדי לאשר התראות."
                        : "הדפדפן הנוכחי אינו תומך בהתראות Push. נסה בדפדפן Chrome / Safari מותקן."
                      : permState === "denied"
                        ? "הרשאת ההתראות נחסמה במכשיר. יש לאפשר התראות דרך הגדרות הדפדפן/האתר ורענון הדף."
                        : permState === "granted"
                          ? "ההתראות מאושרות ויוקפצו ישירות לנייד ולדפדפן בכל עדכון חשוב."
                          : "אשר קבלת התראות כדי שהמערכת תקפיץ לך הודעות דחופות ישירות למסך הפלאפון."}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto justify-end shrink-0">
                {permState === "granted" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSendTestPush}
                    disabled={isTestingPush}
                    className="h-9 px-4 gap-1.5"
                  >
                    {isTestingPush ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BellRing className="w-3.5 h-3.5 text-primary" />
                    )}
                    בדוק התראה במכשיר
                  </Button>
                ) : permState === "default" ? (
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleEnablePush}
                    disabled={isTestingPush}
                    className="h-9 px-4 gap-1.5"
                  >
                    {isTestingPush ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    אשר והפעל התראות
                  </Button>
                ) : null}
              </div>
            </div>
          </SectionCard>

          <SectionCard
            icon={Bell}
            title="התראות אישיות"
            badge={
              <div className="flex items-center gap-1.5 bg-primary/5 border border-border/40 px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase">
                <div className="relative flex h-1 w-1">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-1 w-1 bg-emerald-500"></span>
                </div>
                <span className="text-primary">{activeCount} פעילות</span>
              </div>
            }
          >
            <div className="space-y-2.5">
              <SwitchItem
                label="התראות מחלה ממושכת"
                desc="קבל התראה כאשר שוטר נמצא בסטטוס מחלה מעל 4 ימים רצופים"
                checked={formData.notif_sick_leave}
                onChange={(v: boolean) => setToggle("notif_sick_leave", v)}
                icon={AlertCircle}
              />
              <SwitchItem
                label="בקשות העברה חדשות"
                desc="קבל עדכון כאשר מפקד מגיש בקשת העברה הממתינה לאישורך"
                checked={formData.notif_transfers}
                onChange={(v: boolean) => setToggle("notif_transfers", v)}
                icon={ArrowRightLeft}
              />
              <SwitchItem
                label="חוסר דיווח בוקר"
                desc="התראה על שוטרים כפופים שטרם הוזן להם סטטוס נוכחות"
                checked={formData.notif_morning_report}
                onChange={(v: boolean) => setToggle("notif_morning_report", v)}
                icon={Users}
              />
            </div>
          </SectionCard>

          {/* Commander Daily Report Deadline Section */}
          {user?.is_admin && !user?.is_impersonated && (
            <SectionCard
              icon={Clock}
              title="תזכורת דיווח יומי למפקדים"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2.5 bg-primary/10 text-primary rounded-xl shrink-0">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div className="space-y-0.5 text-right">
                    <h4 className="text-xs sm:text-sm font-black text-foreground tracking-tight">
                      שעת יעד להזנת נתוני יחידה
                    </h4>
                    <p className="text-muted-foreground text-[11px] sm:text-xs font-medium leading-relaxed">
                      השעה שבה המפקד נדרש להזין את נתוני היחידה שלו. במידה והדיווח לא בוצע עד שעה זו, תישלח אליו תזכורת.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end shrink-0">
                  <Input
                    type="time"
                    value={localDeadline}
                    onChange={(e) => setLocalDeadline(e.target.value)}
                    aria-label="שעת יעד להזנת נתוני יחידה"
                    className="w-28 h-9 bg-background rounded-xl border-border/60 font-black text-sm text-center font-mono"
                  />

                  <AnimatePresence mode="wait">
                    {hasChanges && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className="flex items-center"
                      >
                        <Button
                          onClick={() =>
                            updateSystemSetting(
                              "morning_report_deadline",
                              localDeadline,
                            )
                          }
                          size="sm"
                          className="h-9 px-4 gap-1.5"
                        >
                          <Save className="w-3.5 h-3.5" />
                          עדכן
                        </Button>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </SectionCard>
          )}
        </div>

        {/* LEFT SIDE - Info & Tips */}
        <div className="col-span-12 lg:col-span-4 space-y-5">
          <SectionCard icon={Info} title="מידע והנחיות">
            <div className="space-y-4 py-1">
              <InfoItemSimple
                title="תדירות עדכונים"
                desc="התראות המערכת נשלחות בזמן אמת ללוח ההתראות ולמכשירים שאושרו."
              />
              <InfoItemSimple
                title="מדרג פיקודי"
                desc="התראות נשלחות רק למפקדים הרלוונטיים בהתאם למדרג הארגוני."
              />
              <InfoItemSimple
                title="הודעות חירום"
                desc="עדכוני אבטחה וחירום יישלחו למנהל המערכת."
              />
            </div>
          </SectionCard>
        </div>
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">סיור מודרך במערכת</p>
          <p className="text-xs text-muted-foreground">מעבר צעד אחר צעד על כל חלקי המערכת והסבר על כל אחד מהם.</p>
        </div>
        <Button id="settings-tour-btn" variant="outline" size="sm" className="h-8 gap-1.5" onClick={startSystemTour}>
          <Compass className="size-3.5" aria-hidden="true" />
          התחלת סיור
        </Button>
      </div>
    </div>
  );
}

// --- Internal UI Components ---

function SectionCard({
  icon: Icon,
  title,
  children,
  badge,
  variant = "default",
}: any) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <div className="flex items-center gap-1.5">
          <Icon className={cn("w-4 h-4", variant === "danger" ? "text-red-500" : "text-primary")} />
          <h3 className={cn("text-xs font-black tracking-tight", variant === "danger" ? "text-red-500" : "text-foreground")}>
            {title}
          </h3>
        </div>
        {badge}
      </div>
      <div className={cn(
        "bg-card/40 backdrop-blur-xl rounded-2xl border p-4 sm:p-5 overflow-hidden h-full",
        variant === "danger" ? "border-red-500/20 bg-red-500/5" : "border-border/40"
      )}>
        {children}
      </div>
    </div>
  );
}

function SwitchItem({ label, desc, checked, onChange, icon: Icon }: any) {
  return (
    <div
      className={cn(
        "flex items-center justify-between p-3 sm:p-4 rounded-xl border transition-all group",
        checked
          ? "bg-primary/[0.02] border-border/60"
          : "bg-background border-border/40 hover:border-border/50",
      )}
    >
      <div className="flex items-center gap-3 text-right min-w-0">
        <div
          className={cn(
            "p-2 rounded-xl transition-all shrink-0",
            checked
              ? "bg-primary/10 text-primary"
              : "bg-muted/40 text-muted-foreground group-hover:bg-muted/60",
          )}
        >
          {Icon && <Icon className="w-4 h-4" />}
        </div>
        <div className="space-y-0.5 min-w-0">
          <label className="font-black text-xs sm:text-sm tracking-tight cursor-pointer block truncate">
            {label}
          </label>
          <p className="text-muted-foreground text-[10px] sm:text-[11px] font-medium leading-relaxed truncate max-w-sm sm:max-w-md md:max-w-lg">
            {desc}
          </p>
        </div>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        className="data-[state=checked]:bg-primary shrink-0"
      />
    </div>
  );
}

function InfoItemSimple({ title, desc }: any) {
  return (
    <div className="flex gap-3 group text-right">
      <div className="w-1.5 h-1.5 rounded-full bg-primary/40 mt-1.5 shrink-0 group-hover:bg-primary transition-colors" />
      <div className="space-y-0.5">
        <h4 className="font-black text-xs sm:text-sm tracking-tight">{title}</h4>
        <p className="text-muted-foreground text-[10px] sm:text-[11px] font-medium leading-relaxed">
          {desc}
        </p>
      </div>
    </div>
  );
}

