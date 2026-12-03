import { Archive, Bug } from "lucide-react";
import apiClient from "@/config/api.client";

export const parseDateSafe = (dateStr: any) => {
  if (!dateStr) return new Date(0);
  if (dateStr instanceof Date) return dateStr;

  if (
    typeof dateStr === "string" &&
    !dateStr.endsWith("Z") &&
    !/[+-]\d{2}:\d{2}$/.test(dateStr)
  ) {
    const parts = dateStr.split(/[-T:]/);
    if (parts.length >= 5) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      const hour = parseInt(parts[3], 10);
      const minute = parseInt(parts[4], 10);
      const second = parts[5] ? parseFloat(parts[5]) : 0;
      return new Date(year, month, day, hour, minute, second);
    }
  }
  return new Date(dateStr);
};

export const getScreenshotUrl = (url?: string) => {
  if (!url) return "";
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  const baseURL = apiClient.defaults.baseURL || "";
  if (baseURL.startsWith("http://") || baseURL.startsWith("https://")) {
    const origin = baseURL.replace(/\/api$/, "");
    return `${origin}${url}`;
  }
  return url;
};

export const isSupportAlias = (id: any) => {
  if (!id) return false;
  const s = String(id).toLowerCase();
  return ["1", "admin", "admin-support", "691b0694-1c0f-49de-9213-1f4ed4ea2936"].includes(s);
};

export const isSameContactId = (id1: any, id2: any) => {
  if (id1 === null || id1 === undefined || id2 === null || id2 === undefined) return false;
  const s1 = String(id1).toLowerCase();
  const s2 = String(id2).toLowerCase();
  if (s1 === s2) return true;
  if (isSupportAlias(s1) && isSupportAlias(s2)) return true;
  return false;
};

export type TicketCategoryType =
  | "archive_restore"
  | "support"
  | "bug"
  | "improvement"
  | "feature";

export const normalizeCategory = (
  category?: string,
  title?: string,
): TicketCategoryType => {
  const cat = (category || "").toLowerCase().trim();
  const t = (title || "").toLowerCase().trim();

  // Archive restore requests
  if (
    cat === "archive_restore" ||
    cat.includes("ארכיון") ||
    cat.includes("שחזור") ||
    t.includes("שחזור מהארכיון") ||
    t.includes("שחזור ארכיון")
  ) {
    return "archive_restore";
  }

  // Bug reports
  if (
    cat === "bug" ||
    cat.includes("באג") ||
    cat.includes("תקלה") ||
    t.includes("באג") ||
    t.includes("תקלה")
  ) {
    return "bug";
  }

  // Improvement suggestions
  if (
    cat === "improvement" ||
    cat.includes("שיפור") ||
    cat.includes("הצעה") ||
    t.includes("שיפור")
  ) {
    return "improvement";
  }

  // New feature requests
  if (
    cat === "feature" ||
    cat.includes("פיצ'ר") ||
    cat.includes("יכולת חדשה") ||
    t.includes("פיצ'ר")
  ) {
    return "feature";
  }

  // General support / help
  return "support";
};

export const feedbackCategoryLabels: Record<string, string> = {
  archive_restore: "שחזור ארכיון",
  support: "קריאת תמיכה",
  bug: "דיווח על באג",
  improvement: "הצעה לשיפור",
  feature: "פיצ'ר חדש",
};
