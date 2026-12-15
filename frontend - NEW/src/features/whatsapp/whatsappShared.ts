import type { DepartmentNode } from "@/types/employee.types";

export const getGatewayUrl = () => {
  if (
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
  ) {
    return "http://localhost:3001";
  }
  return "/api/messaging";
};

export const getEndpoint = (path: string) => {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
  ) {
    const target = cleanPath.startsWith("/api") ? cleanPath : `/api${cleanPath}`;
    return `http://localhost:3001${target.replace("/api/messaging", "/api")}`;
  }
  if (cleanPath.startsWith("/api/messaging")) {
    return cleanPath;
  }
  return cleanPath.replace("/api/whatsapp", "/api/messaging/whatsapp");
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
