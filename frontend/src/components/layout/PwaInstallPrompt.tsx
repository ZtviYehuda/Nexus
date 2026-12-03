import React, { useState, useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Smartphone,
  Download,
  X,
  Share,
  BellRing,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  getNotificationPermission,
  isIOSDevice,
  isNotificationSupported,
  isStandaloneMode,
  requestAndEnableDeviceNotifications,
  sendTestDeviceNotification,
  syncPushSubscription,
} from "@/lib/pushNotifications";

type PromptStep = "install" | "notifications";

export function PwaInstallPrompt() {
  const [showPrompt, setShowPrompt] = useState(false);
  const [step, setStep] = useState<PromptStep>("install");
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isIOS, setIsIOS] = useState(false);
  const [isHttpRemote, setIsHttpRemote] = useState(false);
  const [isRequestingNotif, setIsRequestingNotif] = useState(false);
  const [notifDeniedHint, setNotifDeniedHint] = useState(false);

  useEffect(() => {
    const standalone = isStandaloneMode();
    const ios = isIOSDevice();
    setIsIOS(ios);

    const isRemoteHttp =
      window.location.protocol === "http:" &&
      window.location.hostname !== "localhost" &&
      window.location.hostname !== "127.0.0.1";
    setIsHttpRemote(isRemoteHttp);

    // If user already installed & granted notifications, keep Web Push subscription fresh silently
    if (getNotificationPermission() === "granted") {
      syncPushSubscription().catch(() => {});
    }

    // 1. Inside installed standalone app (iOS 16.4+ & Android): ensure notifications are approved
    if (standalone) {
      const notifDone =
        localStorage.getItem("pwa_notif_onboarding_done") === "true";
      const perm = getNotificationPermission();
      if (!notifDone && isNotificationSupported() && perm === "default") {
        const timer = setTimeout(() => {
          setStep("notifications");
          setShowPrompt(true);
        }, 1200);
        return () => clearTimeout(timer);
      }
      return;
    }

    // 2. Browser pre-install mode: avoid nagging if dismissed already
    const isShownAlready =
      localStorage.getItem("pwa_prompt_shown_v2") === "true";
    if (isShownAlready) {
      return;
    }

    if (ios || isRemoteHttp) {
      const timer = setTimeout(() => {
        setStep("install");
        setShowPrompt(true);
        localStorage.setItem("pwa_prompt_shown_v2", "true");
      }, 3000);
      return () => clearTimeout(timer);
    }

    // 3. Capture native beforeinstallprompt event for Android/Chrome/Desktop
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setStep("install");
      setShowPrompt(true);
      localStorage.setItem("pwa_prompt_shown_v2", "true");
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      if (
        isNotificationSupported() &&
        getNotificationPermission() !== "granted"
      ) {
        setStep("notifications");
        setShowPrompt(true);
      } else {
        setShowPrompt(false);
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener(
        "beforeinstallprompt",
        handleBeforeInstallPrompt,
      );
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;

    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    setDeferredPrompt(null);

    if (outcome === "accepted") {
      // Immediately ask for notification permission in next step if not yet granted
      if (
        isNotificationSupported() &&
        getNotificationPermission() !== "granted"
      ) {
        setStep("notifications");
        setShowPrompt(true);
        return;
      }
    }

    setShowPrompt(false);
  };

  const handleEnableNotifications = async () => {
    setIsRequestingNotif(true);
    setNotifDeniedHint(false);
    try {
      const result = await requestAndEnableDeviceNotifications();
      if (result.permission === "granted") {
        localStorage.setItem("pwa_notif_onboarding_done", "true");
        await sendTestDeviceNotification();
        toast.success("ההתראות אושרו והופעלו במכשיר!", {
          description: "התראת בדיקה נשלחה למכשיר שלך.",
        });
        setShowPrompt(false);
      } else if (result.permission === "denied") {
        setNotifDeniedHint(true);
        localStorage.setItem("pwa_notif_onboarding_done", "true");
        toast.error("התראות נחסמו בדפדפן", {
          description: "ניתן לאפשר התראות בהגדרות הדפדפן / האתר במכשיר.",
        });
      } else {
        toast.info("לא אושרו התראות כרגע. תוכל להפעיל אותן בכל עת בהגדרות.");
      }
    } finally {
      setIsRequestingNotif(false);
    }
  };

  const handleDismiss = () => {
    if (step === "notifications") {
      localStorage.setItem("pwa_notif_onboarding_done", "true");
    } else {
      localStorage.setItem("pwa_prompt_shown_v2", "true");
    }
    setShowPrompt(false);
  };

  return (
    <AnimatePresence>
      {showPrompt && (
        <motion.div
          initial={{ opacity: 0, y: 50, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.95 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
          className="fixed bottom-6 right-6 left-6 md:left-auto md:w-[420px] z-[9999] font-sans"
          dir="rtl"
        >
          <div className="bg-slate-900/95 dark:bg-slate-950/95 text-slate-100 p-5 rounded-[2rem] border border-white/10 shadow-2xl shadow-black/40 backdrop-blur-xl relative overflow-hidden">
            {/* Ambient background glow */}
            <div className="absolute top-0 right-0 w-24 h-24 bg-primary/20 rounded-full blur-2xl pointer-events-none" />

            <button
              onClick={handleDismiss}
              className="absolute top-4 left-4 p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
              aria-label="סגור"
            >
              <X className="w-4 h-4" />
            </button>

            {step === "notifications" ? (
              <>
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-emerald-500/15 rounded-2xl flex items-center justify-center text-emerald-400 shrink-0 border border-emerald-500/20">
                    <BellRing className="w-6 h-6" />
                  </div>

                  <div className="space-y-1.5 flex-1 pr-1">
                    <h3 className="font-black text-[15px] tracking-tight text-white">
                      אישור קבלת התראות במכשיר
                    </h3>
                    <p className="text-[13px] text-slate-300 leading-relaxed">
                      כדי שהמערכת תקפיץ לך התראות בזמן אמת לפלאפון (הודעות,
                      בקשות העברה ודיווחי בוקר) — יש לאשר קבלת התראות.
                    </p>
                    {notifDeniedHint && (
                      <p className="text-[12px] text-amber-300 font-medium pt-1">
                        נראה שההתראות חסומות בהגדרות הדפדפן. פתח את הגדרות האתר
                        ואפשר &quot;התראות&quot;.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex gap-2.5 mt-4 justify-end">
                  <Button
                    variant="ghost"
                    onClick={handleDismiss}
                    disabled={isRequestingNotif}
                    className="h-10 text-[13px] font-bold text-slate-400 hover:text-white hover:bg-white/5 rounded-xl px-4 cursor-pointer"
                  >
                    לא כעת
                  </Button>
                  <Button
                    onClick={handleEnableNotifications}
                    disabled={isRequestingNotif}
                    className="h-10 text-[13px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl px-5 gap-1.5 shadow-lg shadow-emerald-600/20 cursor-pointer"
                  >
                    {isRequestingNotif ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    אשר קבלת התראות
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 bg-primary/10 rounded-2xl flex items-center justify-center text-primary shrink-0">
                    <Smartphone className="w-6 h-6" />
                  </div>

                  <div className="space-y-1.5 flex-1 pr-1">
                    <h3 className="font-black text-[15px] tracking-tight text-white">
                      התקנת אפליקציית Nexus
                    </h3>
                    <p className="text-[13px] text-slate-300 leading-relaxed">
                      {isIOS ? (
                        <span>
                          להוספת המערכת למסך הבית לחץ על כפתור השיתוף{" "}
                          <span className="inline-flex items-center align-middle mx-0.5 p-1 bg-white/10 rounded-lg text-primary">
                            <Share className="w-3.5 h-3.5" />
                          </span>{" "}
                          ב-Safari ובחר <strong>&apos;הוסף למסך הבית&apos;</strong>.
                          לאחר הפתיחה ממסך הבית המערכת תבקש ממך{" "}
                          <strong className="text-emerald-300">
                            לאשר קבלת התראות
                          </strong>
                          .
                        </span>
                      ) : isHttpRemote ? (
                        <span>
                          להוספת המערכת למסך הבית לחץ על תפריט הדפדפן (3 נקודות)
                          ובחר <strong>&apos;הוסף למסך הבית&apos;</strong> או{" "}
                          <strong>&apos;התקן אפליקציה&apos;</strong>.
                        </span>
                      ) : (
                        "התקן את המערכת בטלפון הנייד או במחשב לגישה מהירה וקבלת התראות בזמן אמת ישירות למכשיר."
                      )}
                    </p>
                  </div>
                </div>

                {!isIOS && !isHttpRemote ? (
                  <div className="flex flex-wrap gap-2 mt-4 justify-end">
                    <Button
                      variant="ghost"
                      onClick={handleDismiss}
                      className="h-10 text-[13px] font-bold text-slate-400 hover:text-white hover:bg-white/5 rounded-xl px-3 cursor-pointer"
                    >
                      לא כעת
                    </Button>
                    {isNotificationSupported() &&
                      getNotificationPermission() !== "granted" && (
                        <Button
                          variant="outline"
                          onClick={handleEnableNotifications}
                          disabled={isRequestingNotif}
                          className="h-10 text-[12px] font-bold border-white/15 bg-white/5 hover:bg-white/10 text-emerald-300 rounded-xl px-3.5 gap-1.5 cursor-pointer"
                        >
                          <BellRing className="w-3.5 h-3.5" />
                          אשר התראות
                        </Button>
                      )}
                    <Button
                      onClick={handleInstallClick}
                      className="h-10 text-[13px] font-bold bg-primary hover:bg-primary/95 text-white rounded-xl px-5 gap-1.5 shadow-lg shadow-primary/20 cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      התקן עכשיו
                    </Button>
                  </div>
                ) : (
                  <div className="flex gap-2.5 mt-4 justify-end">
                    <Button
                      onClick={handleDismiss}
                      className="h-10 text-[13px] font-bold bg-primary hover:bg-primary/95 text-white rounded-xl px-5 shadow-lg shadow-primary/20 cursor-pointer"
                    >
                      הבנתי, תודה
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
