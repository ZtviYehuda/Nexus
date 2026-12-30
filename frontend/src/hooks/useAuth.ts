import { useState, useCallback, useRef } from "react";
import apiClient from "@/config/api.client";
import * as endpoints from "@/config/auth.endpoints";
import type { AuthUser, LoginResponse } from "@/types/auth.types";
import { extractErrorMessage } from "@/lib/utils";
import { removePushSubscription } from "@/lib/pushNotifications";

export const useAuth = () => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const isInitialLoad = useRef(true);

  // Function to fetch current user (Me)
  const fetchUser = useCallback(async () => {
    // Only set global loading for the very first fetch
    if (isInitialLoad.current) {
      setLoading(true);
      isInitialLoad.current = false;
    }

    try {
      const token = localStorage.getItem("token");
      if (!token) {
        setUser(null);
        setLoading(false);
        return;
      }
      const { data } = await apiClient.get<any>(
        endpoints.AUTH_ME_ENDPOINT,
      );
      const userObj = data?.user || data?.data || data;
      if (userObj && (userObj.id || userObj.username)) {
        if (userObj.is_admin || userObj.username === "admin") {
          localStorage.removeItem("admin_token");
          userObj.is_impersonated = false;
        } else if (localStorage.getItem("admin_token")) {
          userObj.is_impersonated = true;
        }
        setUser(userObj);
        setError(null);
      } else {
        localStorage.removeItem("token");
        setUser(null);
      }
    } catch (err: any) {
      console.error("Auth me check failed:", err);
      setError("Failed to load user");
      localStorage.removeItem("token");
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  // Login Function
  const login = async (username: string, password: string) => {
    setLoading(true);
    try {
      const { data } = await apiClient.post<LoginResponse>(
        endpoints.AUTH_LOGIN_ENDPOINT,
        {
          username,
          password,
        },
      );

      // A wrong address behind /api may answer 200 with an HTML page
      if (typeof data !== "object" || data === null) throw new Error("Login answered with a non-JSON response");

      if (data.success) {
        const authToken = data.token || (data as any).access_token;
        const userObj = data.user || (data as any).data?.user || (data as any).data;
        localStorage.setItem("token", authToken);
        setUser(userObj);
        setError(null);
        return true;
      }
      return false;
    } catch (err: any) {
      const msg = extractErrorMessage(err, "Login failed");
      setError(msg);
      // Only these mean "wrong username or password"
      if ([400, 401].includes(err?.response?.status)) return false;
      // Locked / rate limited: let the login page show the server's message
      if (err?.response?.status === 429) throw err;
      // Anything else is a server or network problem, not a wrong password
      throw new Error("אי אפשר להתחבר לשרת המערכת כרגע. נסה שוב בעוד כמה דקות.");
    } finally {
      setLoading(false);
    }
  };

  // Logout Function
  const logout = async (hard: boolean = false) => {
    // Needs the token, so before it is removed. A slow network must not block leaving.
    await Promise.race([removePushSubscription(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    if (!hard && user) {
      localStorage.setItem(
        "locked_user",
        JSON.stringify({
          username: user.username,
          first_name: user.first_name,
          last_name: user.last_name,
          id: user.id,
        }),
      );
    } else {
      localStorage.removeItem("locked_user");
    }

    localStorage.removeItem("token");
    localStorage.removeItem("admin_token");
    localStorage.removeItem("dashboard_filters");
    setUser(null);
    if (window.location.pathname !== "/login") {
      window.location.href = "/login";
    }
  };

  // Change Password Function
  const changePassword = async (oldPassword: string, newPassword: string) => {
    setLoading(true);
    try {
      const { data } = await apiClient.post(
        endpoints.AUTH_CHANGE_PASSWORD_ENDPOINT,
        {
          old_password: oldPassword,
          new_password: newPassword,
        },
      );

      if (data.success) {
        // Refresh user data to update must_change_password flag
        await fetchUser();
        return true;
      }
      return false;
    } catch (err: any) {
      setError(extractErrorMessage(err, "Failed to change password"));
      throw err;
    } finally {
      setLoading(false);
    }
  };

  return { user, loading, error, login, logout, fetchUser, changePassword };
};
