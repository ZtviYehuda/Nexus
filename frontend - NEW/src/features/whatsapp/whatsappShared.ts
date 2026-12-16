import type { DepartmentNode } from "@/types/employee.types";
import { authFetch } from "@/config/api.client";

/**
 * WhatsApp calls always go through the Nexus server: it knows who is signed in and uses
 * that user's own WhatsApp session, so nobody can send from someone else's WhatsApp.
 */
export const getEndpoint = (path: string) => {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (cleanPath.startsWith("/api/messaging")) return cleanPath;
  return cleanPath.replace(/^\/api\/whatsapp/, "/api/messaging/whatsapp");
};

export const DISCONNECTED: GatewayStatus = { status: "disconnected", qr: null, user: null, persist: false };

export const whatsappApi = {
  status: async (): Promise<GatewayStatus> => {
    const res = await authFetch(getEndpoint("/api/whatsapp/status"));
    return res.ok ? ((await res.json()) as GatewayStatus) : DISCONNECTED;
  },
  /** Starts pairing; persist=true keeps the connection for next time. */
  connect: async (persist: boolean): Promise<{ ok: boolean; error?: string }> => {
    const res = await authFetch(getEndpoint("/api/whatsapp/connect"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ persist }),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok && data.success !== false, error: data.error };
  },
  logout: async (): Promise<void> => {
    await authFetch(getEndpoint("/api/whatsapp/logout"), { method: "POST" });
  },
  /** A one-time connection ends when the commander is done; a saved one stays. */
  endIfTemporary: async (status: GatewayStatus | null) => {
    if (status && !status.persist && status.status !== "disconnected") {
      await authFetch(getEndpoint("/api/whatsapp/logout"), { method: "POST", keepalive: true }).catch(() => {});
    }
  },
};

export type OrgLevel = "department" | "section" | "team";

export interface OrgTarget {
  level: OrgLevel;
  id: number;
  name: string;
}

export interface GatewayStatus {
  status: "connected" | "connecting" | "disconnected";
  qr: string | null;
  user: { id: string; name: string } | null;
  /** true when the connection is saved for next time */
  persist?: boolean;
  /** the WhatsApp service itself is not running */
  gateway_offline?: boolean;
}

export interface CustomWhatsAppGroup {
  id: string;
  name: string;
  link: string;
  createdAt: string;
}

export interface MessageTemplate {
  id: string;
  label: string;
  title: string;
  content: string;
  isCustom?: boolean;
}

export const DEFAULT_TEMPLATES: MessageTemplate[] = [
  {
    id: "attendance_reminder",
    label: "תזכורת נוכחות",
    title: "תזכורת: דיווח נוכחות יומי",
    content:
      "שלום לכולם,\nנא לדווח נוכחות במערכת בהקדם האפשרי. שוטר שלא דיווח מתבקש לעדכן את המפקד הישיר.\nתודה והמשך יום מוצלח!",
  },
  {
    id: "operational_briefing",
    label: "עדכון מבצעי",
    title: "עדכון מבצעי והנחיות",
    content:
      "צוות יקר,\nלהלן דגשים מבצעיים חשובים לפעילות הקרובה:\n1. שמירה על ערנות וקשר רציף.\n2. וידוא ציוד ותקינות קשר.\nבהצלחה לכולם!",
  },
  {
    id: "team_meeting",
    label: "זימון לתדריך",
    title: "זימון לתדריך / פגישת יחידה",
    content:
      "שלום לכולם,\nהנכם מזומנים לתדריך יחידתי שיתקיים היום.\nנא להגיע בזמן ובמוכנות מלאה.",
  },
  {
    id: "urgent_notice",
    label: "הודעה דחופה",
    title: "הודעה דחופה ליחידה",
    content:
      "שימו לב: הנחיה מיידית לכלל השוטרים.\nנא לאשר קבלת הודעה זו מול המפקד בהקדם.",
  },
];

export const cleanUnitName = (name: string): string => {
  if (!name) return "";
  return name.replace(/^(\d+\s*[-–.]\s*)/, "").trim();
};

export const canCommanderEditUnit = (
  user: any,
  target: OrgTarget,
  structure: DepartmentNode[],
): boolean => {
  if (!user) return false;
  if (user.is_admin || user.is_division_commander) return true;

  if (user.commands_department_id) {
    if (target.level === "department") {
      return target.id === user.commands_department_id;
    }
    const dept = structure.find((d) => d.id === user.commands_department_id);
    if (!dept) return false;
    if (target.level === "section") {
      return dept.sections?.some((s) => s.id === target.id) ?? false;
    }
    if (target.level === "team") {
      return (
        dept.sections?.some((s) => s.teams?.some((t) => t.id === target.id)) ??
        false
      );
    }
  }

  if (user.commands_section_id) {
    if (target.level === "department") return false;
    if (target.level === "section") {
      return target.id === user.commands_section_id;
    }
    if (target.level === "team") {
      for (const d of structure) {
        const sec = d.sections?.find((s) => s.id === user.commands_section_id);
        if (sec) {
          return sec.teams?.some((t) => t.id === target.id) ?? false;
        }
      }
    }
  }

  if (user.commands_team_id) {
    return target.level === "team" && target.id === user.commands_team_id;
  }

  return false;
};
