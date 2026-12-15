import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import apiClient from "@/config/api.client";
import { useAuthContext } from "@/context/AuthContext";

export interface Alert {
  id: string;
  type: "warning" | "danger" | "info";
  title: string;
  description: string;
  link: string;
  read_at?: string;
  data?: any;
}

function useNotificationsState(active: boolean) {
  const { user } = useAuthContext();
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [history, setHistory] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const isInitialLoadRef = useRef(true);

  const fetchAlerts = async (silent: boolean = false) => {
    if (!user) return;
    if (!silent && isInitialLoadRef.current && alerts.length === 0) {
      setLoading(true);
    }
    try {
      const { data } = await apiClient.get<Alert[]>("/notifications/alerts");
      // The API now returns only unread alerts
      // Only update state if alerts actually changed to prevent jumping/flickering re-renders
      setAlerts((prev) => {
        if (prev.length === data.length && prev.every((p, i) => p.id === data[i]?.id && p.read_at === data[i]?.read_at)) {
          return prev;
        }
        return data;
      });
    } catch (err) {
      console.error("Failed to fetch alerts:", err);
    } finally {
      if (!silent) {
        setLoading(false);
        isInitialLoadRef.current = false;
      }
    }
  };

  const fetchHistory = async () => {
    if (!user) return;
    setLoadingHistory(true);
    try {
      const { data } = await apiClient.get<Alert[]>(
        "/notifications/alerts/history",
      );
      setHistory(data);
    } catch (err) {
      console.error("Failed to fetch notification history:", err);
    } finally {
      setLoadingHistory(false);
    }
  };

  const markAsRead = async (notificationId: string) => {
    try {
      // Find the alert to send its snapshot details
      const alert = alerts.find((a) => a.id === notificationId);

      await apiClient.post(`/notifications/alerts/${notificationId}/read`, {
        title: alert?.title,
        description: alert?.description,
        type: alert?.type,
        link: alert?.link,
      });

      // Remove from active alerts and refetch history if needed
      setAlerts((prev) => prev.filter((a) => a.id !== notificationId));
      fetchHistory(); // Refresh history immediately
    } catch (err) {
      console.error("Failed to mark notification as read:", err);
    }
  };

  const markAsUnread = async (notificationId: string) => {
    try {
      await apiClient.delete(`/notifications/alerts/${notificationId}/read`);

      // Remove from history immediately
      setHistory((prev) => prev.filter((a) => a.id !== notificationId));

      // Fetch active alerts and history immediately to reflect changes in both lists and badges
      await Promise.all([fetchAlerts(false), fetchHistory()]);
    } catch (err) {
      console.error("Failed to mark notification as unread:", err);
    }
  };

  const markAllAsRead = async () => {
    try {
      if (alerts.length === 0) return;

      // Prepare payload with all necessary snapshot data
      const notificationsPayload = alerts.map((alert) => ({
        id: alert.id,
        title: alert.title,
        description: alert.description,
        type: alert.type,
        link: alert.link,
      }));

      await apiClient.post(
        `/notifications/alerts/read-all`,
        notificationsPayload,
      );

      // Clear all alerts from local state immediately
      setAlerts([]);

      // Refresh history to include newly read items
      fetchHistory();
    } catch (err) {
      console.error("Failed to mark all as read:", err);
    }
  };

  const toggleRead = async (id: string, currentlyRead: boolean = false) => {
    if (currentlyRead) {
      await markAsUnread(id);
    } else {
      await markAsRead(id);
    }
  };

  useEffect(() => {
    // Poll only while something on screen shows alerts (as before, when each screen polled itself)
    if (!active) return;
    isInitialLoadRef.current = true;
    fetchAlerts(false);
    // Silent refresh; background tabs wait for the focus event below
    const interval = setInterval(() => !document.hidden && fetchAlerts(true), 8000);
    const handleFocus = () => fetchAlerts(true);
    window.addEventListener("focus", handleFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", handleFocus);
    };
  }, [user, active]);

  const unreadCount = alerts.length; // All alerts shown are unread

  return {
    alerts,
    history,
    loading,
    loadingHistory,
    unreadCount,
    readIds: [] as string[], // Deprecated, kept for compatibility
    refreshAlerts: fetchAlerts,
    fetchHistory,
    markAllAsRead,
    toggleRead,
    markAsRead,
    markAsUnread,
  };
}

type NotificationsValue = ReturnType<typeof useNotificationsState>;

const NotificationsContext = createContext<{
  value: NotificationsValue;
  subscribe: () => () => void;
} | null>(null);

/**
 * One shared alerts state and one 8-second poll for the whole app. Before, every
 * component that used useNotifications() ran its own copy of the poll.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [subscribers, setSubscribers] = useState(0);
  const value = useNotificationsState(subscribers > 0);
  const subscribe = useCallback(() => {
    setSubscribers((n) => n + 1);
    return () => setSubscribers((n) => n - 1);
  }, []);
  return createElement(NotificationsContext.Provider, { value: { value, subscribe } }, children);
}

export function useNotifications(): NotificationsValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error("useNotifications must be used inside <NotificationsProvider>");
  const { subscribe } = ctx;
  useEffect(() => subscribe(), [subscribe]);
  return ctx.value;
}
