import apiClient from "@/config/api.client";

export type NotificationPermissionState = NotificationPermission | "unsupported";

export function isNotificationSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

export function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as any).standalone === true
  );
}

export function isIOSDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(window.navigator.userAgent) &&
    !(window as any).MSStream
  );
}

export function getNotificationPermission(): NotificationPermissionState {
  if (!isNotificationSupported()) return "unsupported";
  return Notification.permission;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getActiveServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }

  try {
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      const swUrl = import.meta.env.PROD ? "/sw.js" : "/sw-notifications.js";
      reg = await navigator.serviceWorker.register(swUrl);
    }

    const readyWithTimeout = Promise.race([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration | null>((resolve) =>
        setTimeout(() => resolve(reg || null), 2500),
      ),
    ]);

    return (await readyWithTimeout) || reg || null;
  } catch (err) {
    console.warn("Service Worker registration check failed:", err);
    return null;
  }
}

export async function showDeviceNotification(
  title: string,
  body: string,
  options?: { tag?: string; url?: string; once?: boolean },
): Promise<boolean> {
  if (!isNotificationSupported() || Notification.permission !== "granted") {
    return false;
  }

  const tag = options?.tag || "nexus-alert";
  const url = options?.url || "/";

  const reg = await getActiveServiceWorkerRegistration();
  if (reg && typeof reg.showNotification === "function") {
    try {
      // With `once`, an event the server already pushed under this tag is not announced again
      if (options?.once && (await reg.getNotifications?.({ tag }))?.length) return true;
      await reg.showNotification(title, {
        body,
        icon: "/pwa-192x192.png",
        badge: "/pwa-192x192.png",
        dir: "rtl",
        lang: "he",
        tag,
        renotify: true,
        vibrate: [200, 100, 200],
        data: { url },
      } as NotificationOptions & { renotify?: boolean; vibrate?: number[] });
      return true;
    } catch (err) {
      console.warn("SW showNotification failed, falling back:", err);
    }
  }

  // Fallback for desktop browsers if SW isn't ready (Note: Android Chrome disallows `new Notification()`)
  try {
    const notif = new Notification(title, {
      body,
      icon: "/pwa-192x192.png",
      dir: "rtl",
      lang: "he",
      tag,
    });
    notif.onclick = () => {
      window.focus();
      if (url && window.location.pathname !== url) {
        window.location.href = url;
      }
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}

export async function syncPushSubscription(): Promise<boolean> {
  if (
    !isNotificationSupported() ||
    Notification.permission !== "granted" ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator)
  ) {
    return false;
  }

  try {
    const reg = await getActiveServiceWorkerRegistration();
    if (!reg || !("pushManager" in reg)) {
      return false;
    }

    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      const { data } = await apiClient.get<{
        success: boolean;
        public_key?: string;
      }>("/notifications/push/vapid-public-key");

      if (!data?.public_key) {
        return false;
      }

      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(
          data.public_key,
        ) as BufferSource,
      });
    }

    if (subscription) {
      await apiClient.post("/notifications/push/subscribe", {
        subscription: subscription.toJSON(),
      });
      return true;
    }
    return false;
  } catch (err) {
    console.warn("Push subscription sync skipped/failed:", err);
    return false;
  }
}

/** On logout: this device must stop receiving the previous user's notifications. */
export async function removePushSubscription(): Promise<void> {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const subscription = await reg?.pushManager?.getSubscription();
    if (!subscription) return;
    const { endpoint } = subscription;
    // Local first: it works even when the session already expired
    await subscription.unsubscribe();
    await apiClient.post("/notifications/push/unsubscribe", { endpoint });
  } catch (err) {
    console.warn("Push unsubscribe failed:", err);
  }
}

export async function requestAndEnableDeviceNotifications(): Promise<{
  permission: NotificationPermissionState;
  pushSubscribed: boolean;
}> {
  if (!isNotificationSupported()) {
    return { permission: "unsupported", pushSubscribed: false };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === "default") {
    permission = await Notification.requestPermission();
  }

  if (permission !== "granted") {
    return { permission, pushSubscribed: false };
  }

  const pushSubscribed = await syncPushSubscription();
  return { permission: "granted", pushSubscribed };
}

export async function sendTestDeviceNotification(): Promise<{
  displayedLocally: boolean;
  pushSent: number;
}> {
  const displayedLocally = await showDeviceNotification(
    "ההתראות פעילות במכשיר ✅",
    "מעולה! מעתה תקבל התראות ועדכונים בזמן אמת ישירות לנייד.",
    { tag: "nexus-test-local", url: "/" },
  );

  let pushSent = 0;
  try {
    await syncPushSubscription();
    const { data } = await apiClient.post<{ sent?: number }>(
      "/notifications/push/test",
    );
    pushSent = data?.sent || 0;
  } catch {
    // Local SW notification still verifies mobile OS notification display
  }

  return { displayedLocally, pushSent };
}
