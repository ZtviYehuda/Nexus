import { createRoot } from "react-dom/client";
import "./index.css";
import { AppRouter } from "./router";
import { AuthProvider } from "@/context/AuthContext";
import { ThemeProvider } from "@/context/ThemeContext";
import { Toaster } from "sonner";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { DateProvider } from "@/context/DateContext";
import { FeedbackProvider } from "@/context/FeedbackContext";
import { EmployeeProvider } from "@/context/EmployeeContext";
import { ChatProvider } from "@/context/ChatContext";
import { NotificationsProvider } from "@/hooks/useNotifications";
import { OfflineIndicator } from "./components/common/OfflineIndicator";

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <AuthProvider>
      <ThemeProvider>
        <DateProvider>
          <FeedbackProvider>
            <EmployeeProvider>
              <ChatProvider>
                <NotificationsProvider>
                  <OfflineIndicator />
                  <AppRouter />
                  <Toaster duration={1800} richColors position="top-center" dir="rtl" />
                </NotificationsProvider>
              </ChatProvider>
            </EmployeeProvider>
          </FeedbackProvider>
        </DateProvider>
      </ThemeProvider>
    </AuthProvider>
  </ErrorBoundary>
);

// Register Service Worker for PWA & mobile push notifications
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    const swUrl = import.meta.env.PROD ? "/sw.js" : "/sw-notifications.js";
    navigator.serviceWorker.register(swUrl).catch(() => {});
  });
}

