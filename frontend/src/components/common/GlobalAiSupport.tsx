import React, { useState, useEffect, useRef } from "react";
import apiClient from "@/config/api.client";
import {
  X,
  Send,
  History,
  ExternalLink,
  Square,
  Minus,
  CalendarDays,
  RotateCcw,
  Trash2,
  HelpCircle,
  MessageSquare,
  Users,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useNavigate, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/context/ThemeContext";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { TourGuideOverlay } from "./TourGuideOverlay";
import { SYSTEM_TOUR_EVENT } from "./TourWelcomeCard";
import type { TourStep } from "./TourGuideOverlay";
import { useChat } from "@/context/ChatContext";
import { useAuthContext } from "@/context/AuthContext";
import { Cog } from "lucide-react";

const TOUR_STEPS: TourStep[] = [
  {
    id: "welcome_nav",
    selector: "#sidebar-nav, #mobile-bottom-nav",
    path: "/",
    title: "ברוכים הבאים – תפריט הניווט",
    content:
      "זה התפריט הראשי של המערכת. מכאן עוברים בין כל העמודים: לוח בקרה, מעקב נוכחות, סידור עבודה, ניהול שוטרים, בקשות העברה, מרכז ההודעות וההגדרות. בטלפון התפריט נמצא בתחתית המסך. בסיור נעבור על כל עמוד, צעד אחר צעד. אפשר להתקדם עם החצים במקלדת ולצאת בכל רגע עם Esc.",
  },
  {
    id: "system_status",
    selector: "#system-status-dot, #mobile-system-status-dot",
    path: "/",
    title: "חיווי חיבור למערכת",
    content:
      "הנקודה הירוקה מראה שהחיבור לשרת פעיל ומאובטח. אם היא משנה צבע – יש בעיית חיבור, והנתונים עלולים לא להתעדכן עד שהחיבור חוזר.",
  },
  {
    id: "date_header",
    selector: "[data-date-header]",
    path: "/",
    title: "בחירת תאריך",
    content:
      "התאריך שבראש המסך קובע לאיזה יום מוצגים כל הנתונים. לחיצה עליו פותחת לוח שנה, וכך אפשר לראות תמונת מצב של כל יום – גם ימים קודמים. נתונים מלפני יותר משלושה חודשים נמצאים בארכיון ודורשים אישור צפייה מצוות התמיכה.",
  },
  {
    id: "chat_status_step",
    selector: "#notifications-messages-btn",
    path: "/",
    title: "הודעות, צ׳אט והתראות",
    content:
      "כאן מתרכזות כל ההודעות: צ׳אט ישיר עם המפקדים ביחידה, הודעות מערכת והתראות (למשל שוטרים שלא דיווחו או בקשות שממתינות לטיפול). המספר על הכפתור מראה כמה דברים חדשים מחכים לכם.",
  },
  {
    id: "group_message_step",
    selector: "#group-message-btn",
    path: "/",
    title: "שליחת הודעה קבוצתית בצ׳אט",
    content:
      "בצ׳אט שבצד אפשר לשלוח הודעה אחת לקבוצה שלמה – מחלקה, מדור או חוליה – במקום לכתוב לכל אחד בנפרד. כאן גם רואים מי מחובר עכשיו ומעדכנים את הסטטוס האישי שלכם.",
  },
  {
    id: "report_hub",
    selector: "#dashboard-report-hub-button, #report-hub-card-mobile",
    path: "/",
    title: "מרכז הדוחות",
    content:
      "מכאן מפיקים דוחות: דוח נוכחות יומי, דוחות תקופתיים, וייצוא ל-PDF, לאקסל או לתמונה שאפשר לשלוח ישר לקבוצת הוואטסאפ של היחידה.",
  },
  {
    id: "dashboard_event",
    selector: "#dashboard-event-button, #mobile-event-button",
    path: "/",
    title: "אירוע יחידתי",
    content:
      "קביעת יום מיוחד לכל היחידה או לחלק ממנה – יום מחלקה, יום מדור, תדריך או פעילות. האירוע מעדכן את הסטטוס של כל המשתתפים באותו יום, בלי לעבור על כל אחד.",
  },
  {
    id: "dashboard_broadcast",
    selector: "#dashboard-broadcast-button, #mobile-broadcast-button",
    path: "/",
    title: "רשימת תפוצה – הודעה ליחידה",
    content:
      "שליחת הודעה לכל היחידה בשני שלבים: קודם בוחרים למי (כל היחידה, שוטרים מסוימים לפי חוליה, או קבוצות וואטסאפ), ואז כותבים את ההודעה. אפשר לכתוב לבד, לבחור נוסח מוכן, או לתת למחולל ה-AI לנסח לפי נושא, מועד, מיקום וסגנון. ההודעה נשלחת בוואטסאפ ו/או כהודעה בתוך המערכת.",
  },
  {
    id: "dashboard_filter",
    selector: "#dashboard-filter-btn, #mobile-filter-trigger",
    path: "/",
    title: "סינון הנתונים",
    content:
      "הסינון קובע את מה שמוצג בכל לוח הבקרה. אפשר לסנן לפי יחידה (מחלקה, מדור, חוליה), לפי סטטוס – גם כמה סטטוסים יחד – לפי מעמד שירות ולפי קבוצות גיל או טווח גילאים מותאם. הסינונים הפעילים מופיעים כתגיות ליד הכותרת, ואפשר להסיר כל אחד בלחיצה.",
  },
  {
    id: "attendance_trend",
    selector: "#attendance-trend-card",
    path: "/",
    title: "מגמת זמינות",
    content:
      "גרף שמראה איך השתנה אחוז הזמינות לאורך זמן – בתצוגה יומית, שבועית או חודשית. הקו המקווקו הוא הממוצע לתקופה. זה עוזר לזהות ימים חלשים ודפוסים חוזרים.",
  },
  {
    id: "status_distribution",
    selector: "#attendance-snapshot-card",
    path: "/",
    title: "חלוקת סטטוסים",
    content:
      "תרשים של התפלגות השוטרים לפי סטטוס ביום שנבחר – משרד, חופשה, מחלה, קורס ועוד. לחיצה על סטטוס מסננת את כל לוח הבקרה לפיו, ואפשר לעבור בין תרשים עוגה לתרשים עמודות.",
  },
  {
    id: "stats_comparison",
    selector: "#stats-comparison-card",
    path: "/",
    title: "השוואת כוח אדם",
    content:
      "השוואת אחוזי הזמינות בין היחידות שתחת פיקודכם. לחיצה על יחידה נכנסת פנימה ומציגה את הנתונים שלה בלבד. אפשר גם לייצא או לשתף את ההשוואה.",
  },
  {
    id: "age_distribution",
    selector: "#age-distribution-card",
    path: "/",
    title: "חתך גילאים",
    content:
      "התפלגות השוטרים לפי קבוצות גיל (18–24, 25–34, 35–44, 45–54, 55+) והגיל הממוצע ביחידה. לחיצה על קבוצה מסננת את הנתונים לפיה.",
  },
  {
    id: "birthdays",
    selector: "#birthdays-card",
    path: "/",
    title: "ימי הולדת השבוע",
    content:
      "מי חוגג היום ובשבוע הקרוב. מכאן שולחים ברכה בוואטסאפ – מנוסח מוכן, ניסוח עצמי, או בלחיצה על \"נסח עם AI\" בכמה סגנונות. המערכת זוכרת למי כבר נשלחה ברכה.",
  },
  {
    id: "page_attendance",
    selector: '[data-tour="nav-/attendance"], [data-tour="mnav-/attendance"]',
    path: "/attendance",
    title: "עמוד מעקב נוכחות",
    content:
      "כאן מנהלים את הנוכחות היומית: רואים מי דיווח ומה הסטטוס של כל שוטר, מעדכנים סטטוסים ומפיקים דוחות.",
  },
  {
    id: "attendance_header",
    selector: "#attendance-header",
    path: "/attendance",
    title: "ניהול נוכחות יומי",
    content:
      "סרגל העמוד: בחירת היום, סינון לפי מדור או חוליה וחיפוש שוטר. הרשימה מתחת מראה לכל שוטר את הסטטוס שלו, ואפשר לשנות אותו בלחיצה.",
  },
  {
    id: "bulk_update",
    selector: "#bulk-update-btn, #mobile-bulk-update-btn",
    path: "/attendance",
    title: "עדכון מרוכז",
    content:
      "עדכון סטטוס לכמה שוטרים בבת אחת – למשל כל החוליה במשרד. בוחרים את השוטרים, בוחרים סטטוס, וזהו.",
  },
  {
    id: "self_report",
    selector: "#self-report-button, #mobile-self-report-btn",
    path: "/attendance",
    title: "דיווח עצמי",
    content: "עדכון הנוכחות שלכם להיום בלחיצה אחת, בלי לחפש את עצמכם ברשימה.",
  },
  {
    id: "attendance_export",
    selector: "#attendance-export-btn, #mobile-attendance-export-btn",
    path: "/attendance",
    title: "ייצוא נוכחות",
    content: "ייצוא דוח הנוכחות לאקסל או ל-PDF, או שיתוף ישיר לוואטסאפ.",
  },
  {
    id: "attendance_calendar",
    selector: "#attendance-calendar-btn, #mobile-attendance-calendar-btn",
    path: "/attendance",
    title: "תצוגת לוח שנה",
    content:
      "מעבר מרשימה יומית לתצוגה חודשית, שמראה את הנוכחות לאורך כל החודש ומאפשרת לסנן לפי סטטוס וגיל.",
  },
  {
    id: "roster_grid",
    selector: "#roster-page-container",
    path: "/roster",
    title: "סידור עבודה",
    content:
      "כאן בונים את הסידור לימים הקרובים: לכל שוטר ולכל יום קובעים סטטוס מראש – משרד, חופשה, קורס, תגבור ועוד. הסידור מתעדכן אוטומטית בנוכחות של אותו יום.",
  },
  {
    id: "roster_status_change",
    selector: "#tour-roster-cell, #mobile-tour-roster-cell, #tour-roster-dialog",
    path: "/roster",
    title: "שיבוץ שוטר",
    content:
      "במחשב: מעבירים את העכבר מעל תא ולוחצים על הפלוס (+). בטלפון: לוחצים על שורת השוטר. נפתח חלון עם הסטטוסים לבחירה.",
  },
  {
    id: "roster_weekend_holidays",
    selector: "#tour-roster-weekend-cell, #mobile-tour-roster-weekend-cell, #tour-roster-dialog",
    path: "/roster",
    title: "סופי שבוע וחגים",
    content:
      'בשישי, שבת וחגים אין שיבוץ עבודה רגיל. אפשר לשבץ רק "תגבור" או "אחר" עם הסבר חופשי.',
  },
  {
    id: "page_employees",
    selector: '[data-tour="nav-/employees"], [data-tour="mnav-/employees"], #employees-search-container',
    path: "/employees",
    title: "ניהול שוטרים",
    content:
      "רשימת כל השוטרים ביחידה. לחיצה על שוטר פותחת את הכרטיס שלו: פרטים אישיים, שיוך ארגוני, מעמד, היסטוריית נוכחות ואפשרות עריכה.",
  },
  {
    id: "employees_search",
    selector: "#employees-search-container",
    path: "/employees",
    title: "חיפוש וסינון שוטרים",
    content: "חיפוש לפי שם, מספר אישי או טלפון, וסינון לפי יחידה ומעמד.",
  },
  {
    id: "add_employee_btn",
    selector: "#add-employee-button, #import-employees-button",
    path: "/employees",
    title: "קליטת שוטרים חדשים",
    content:
      'שוטר חדש? "הוספה" יוצרת אותו במערכת תוך שניות. להרבה שוטרים בבת אחת – "ייבוא מקובץ" מעלה קובץ אקסל או CSV.',
  },
  {
    id: "page_transfers",
    selector: '[data-tour="nav-/transfers"], [data-tour="mnav-/transfers"], #main-content',
    path: "/transfers",
    title: "בקשות העברה",
    content:
      "העברת שוטר בין יחידות עוברת כאן: יוצרים בקשה, היחידה המקבלת מאשרת או דוחה, ורואים את הסטטוס של כל בקשה. בקשות שממתינות לכם מופיעות גם בהתראות.",
  },
  {
    id: "page_messaging",
    selector: '[data-tour="nav-/messaging"], [data-tour="mnav-/messaging"], #main-content',
    path: "/messaging",
    title: "מרכז הודעות ותקשורת",
    content:
      "כל התקשורת במקום אחד: צ׳אט עם מפקדים, הודעות תפוצה בוואטסאפ, פניות לצוות התמיכה (הצעות, תקלות ובקשות שחזור מהארכיון) ועדכוני \"מה חדש\" במערכת.",
  },
  {
    id: "messaging_broadcast",
    selector: "#tab-whatsapp-broadcast",
    path: "/messaging",
    title: "תפוצה בוואטסאפ",
    content:
      "שליחת הודעה לקבוצת שוטרים בוואטסאפ: בוחרים נמענים (כולם, צוות או שוטרים מסוימים), כותבים הודעה או מנסחים עם AI, ושולחים בבת אחת.",
  },
  {
    id: "broadcast_tree",
    selector: "#broadcast-tree, #tab-whatsapp-broadcast",
    path: "/messaging?tab=whatsapp-broadcast",
    title: "בחירת נמענים",
    content:
      "בעץ היחידות בוחרים למי לשלוח: מחלקה, מדור, צוות או שוטרים בודדים. אפשר לחפש לפי שם, לסמן הכול, או לעבור ללשונית \"קבוצות מותאמות\" כדי לשמור קבוצות קבועות לשימוש חוזר. סמל הקישור ליד יחידה פותח את קבוצת הוואטסאפ שלה.",
  },
  {
    id: "broadcast_composer",
    selector: "#broadcast-composer",
    path: "/messaging?tab=whatsapp-broadcast",
    title: "ניסוח ההודעה",
    content:
      "כאן כותבים את ההודעה: בוחרים תבנית מוכנה או כותבים חופשי, ואפשר להיעזר ב\"מחולל AI\" שינסח בשבילכם. \"+ תבנית\" שומר את הנוסח לפעם הבאה, ו\"חבר QR\" מחבר את חשבון הוואטסאפ לשליחה ישירה מהמערכת.",
  },
  {
    id: "broadcast_actions",
    selector: "#broadcast-actions",
    path: "/messaging?tab=whatsapp-broadcast",
    title: "שליחה",
    content:
      "\"שתף בוואטסאפ\" פותח את ההודעה בוואטסאפ לשליחה, \"העתק\" מעתיק אותה ללוח, ו\"שידור התראה במערכת\" שולח אותה כהתראה לכל הנמענים שנבחרו בתוך Nexus.",
  },
  {
    id: "messaging_tickets",
    selector: "#tab-admin-tickets, #tab-my-tickets",
    path: "/messaging",
    title: "פניות",
    content:
      "כאן מטפלים בפניות: הצעות לשיפור, דיווח על תקלות ובקשות לצפייה בנתונים מהארכיון. מנהלים רואים את כל הפניות ומאשרים או דוחים אותן; משתמשים רואים את הפניות שלהם ואת הסטטוס של כל אחת.",
  },
  {
    id: "settings_profile",
    selector: "#profile-tab",
    path: "/settings?tab=profile",
    title: "הגדרות – פרטים אישיים",
    content: "עדכון שם, טלפון, תמונה ופרטי קשר.",
  },
  {
    id: "settings_statuses",
    selector: "#statuses-tab",
    path: "/settings?tab=statuses",
    title: "הגדרות – סטטוסים וזמינות",
    content:
      "קובעים אילו סטטוסים נחשבים \"זמין\" לצורך חישוב אחוז הזמינות בלוח הבקרה, ומנהלים את רשימת הסטטוסים.",
  },
  {
    id: "appearance_palette",
    selector: "#appearance-settings-page, #appearance-tab",
    path: "/settings?tab=appearance",
    title: "הגדרות – נראות",
    content: "מצב בהיר או כהה, גודל הגופן וצבע המערכת.",
  },
  {
    id: "settings_security",
    selector: "#security-tab",
    path: "/settings?tab=security",
    title: "הגדרות – אבטחה",
    content: "החלפת סיסמה וניהול חיבורים פעילים. מומלץ להחליף סיסמה מדי כמה חודשים.",
  },
  {
    id: "settings_notifications",
    selector: "#notifications-tab",
    path: "/settings?tab=notifications",
    title: "הגדרות – התראות",
    content: "בחירה אילו התראות לקבל ואיך – בתוך המערכת או כהתראות לטלפון.",
  },
  {
    id: "tour_again",
    selector: "#settings-tour-btn",
    path: "/settings?tab=notifications",
    title: "אפשר לחזור לסיור בכל רגע",
    content:
      'אפשר להפעיל את הסיור שוב בכל רגע מכאן – הגדרות › התראות › "התחלת סיור". לשאלות נוספות, צ׳אט התמיכה בפינת המסך זמין תמיד.',
  },
  {
    id: "personal_profile",
    selector: "#sidebar-profile-container, #sidebar-profile-link-collapsed",
    path: "/settings?tab=notifications",
    title: "הפרופיל שלכם",
    content:
      "לחיצה על השם או התמונה בתחתית התפריט מובילה לעדכון הפרטים האישיים, קוד PIN וזיהוי ביומטרי. זהו, סיימנו – עכשיו אתם מכירים את כל המערכת!",
  },
];

interface Message {
  id: string;
  text: string;
  isBot: boolean;
  action?: { label: string; stepId: string };
  suggestions?: { label: string; stepId: string }[];
}

// Higher Intelligence Knowledge Base with Weighting Logic
const KNOWLEDGE_BASE = [
  {
    id: "roster",
    title: "סידור עבודה ומשמרות",
    keywords: [
      "משמרת",
      "משמרות",
      "סידור",
      'לו"ז',
      "לוז",
      "תכנון",
      "שבוע הבא",
      "שיבוץ",
      "סידור עבודה",
      "רוסטר",
      "שבתות",
      "לילות",
      "בקרים",
      "תורנות",
      "שיבוצים",
    ],
    context: ["עבודה", "מתי", "איפה", "איך", "לוח", "זמנים"],
    description:
      'את סידור העבודה והמשמרות לשבוע הקרוב מנהלים בדף ה"רוסטר". שם תוכל לשבץ עובדים לכל יום בשבוע.',
    stepId: "roster_grid",
  },
  {
    id: "add_employee",
    title: "הוספת עובד חדש",
    keywords: [
      "להוסיף",
      "חדש",
      "קליטה",
      "להקים",
      "רישום",
      "הוספה",
      "נוסיף",
      "לשים",
      "עוד",
      "מינוי",
      "גיוס",
      "מצטרף",
    ],
    context: ["עובד", "שוטר", "עובדים", "מישהו", "אדם", "איש"],
    description:
      "כדי להוסיף עובד חדש ליחידה, עליך לעבור לדף ניהול עובדים וללחוץ על כפתור הוספה (סימן הפלוס).",
    stepId: "add_employee_btn",
  },
  {
    id: "personal_profile_kb",
    title: "עדכון פרופיל אישי ופרטים",
    keywords: [
      "פרטים",
      "פרופיל",
      "אישי",
      "לעדכן פרטים",
      "לשנות סיסמא",
      "פין",
      "PIN",
      "עדכון פרופיל",
      "הגדרות שלי",
      "עריכת פרופיל",
    ],
    context: ["פרופיל", "משתמש", "אישי", "הגדרות"],
    description:
      "כדי לעדכן את הפרטים האישיים שלך, להגדיר קוד PIN או לשנות סיסמה, לחץ על שמך או תמונת הפרופיל שלך בתחתית תפריט הצד.",
    stepId: "personal_profile",
  },
  {
    id: "attendance",
    title: "דיווח נוכחות",
    keywords: [
      "נוכחות",
      "לדווח",
      "סטטוס",
      "יומן",
      "איפה",
      "זמינות",
      "חופש",
      "מחלה",
      "משרד",
      "דיווח",
      "איפה כולם",
      "נמצאים",
      "נוכחים",
      "חסרים",
      "לא הגיעו",
      "נפקדים",
    ],
    context: ["שוטר", "עובד", "מצב", "רשימה"],
    description:
      "ניהול הנוכחות היומי מתבצע בדף היומן. שם מעדכנים מי נמצא ביחידה ברגע זה.",
    stepId: "attendance_header",
  },
  {
    id: "reports",
    title: "הפקת דוחות",
    keywords: [
      "דוח",
      "דוחות",
      "PDF",
      "להפיק",
      "לשלוח",
      "תמונה",
      "וואטסאפ",
      "ייצוא",
      "סטטיסטיקה",
      "סיכום",
      "נתונים",
      "גרפים",
      "קובץ",
    ],
    context: ["נתונים", "להוציא", "הדפסה", "פרסום"],
    description:
      'את כל הדוחות היחידתיים ניתן להפיק מתוך "מרכז הדוחות" בלוח הבקרה הראשי. במסך הנוכחות ניתן גם לייצא נתונים בעזרת כפתור הייצוא.',
    stepId: "report_hub",
  },
  {
    id: "excel_export",
    title: "ייצוא דוח אקסל (Excel)",
    keywords: [
      "אקסל",
      "excel",
      "EXCEL",
      "ייצוא אקסל",
      "קובץ אקסל",
      "דוח אקסל",
      "להוריד אקסל",
      "ייצוא נתונים",
      "ייצוא נוכחות",
      "לפי תאריך",
      "ייצוא לפי תאריך",
      "אקסלים",
      "קובצי אקסל",
    ],
    context: ["דוח", "דוחות", "נוכחות", "קובץ", "ייצוא"],
    description:
      'כדי לייצא דוח נוכחות מפורט בפורמט Excel או PDF לפי טווח תאריכים מוגדר, לחץ על "ייצוא" הממוקם בסרגל הכלים העליון במסך הנוכחות.',
    stepId: "attendance_export",
  },
  {
    id: "attendance_trend_kb",
    title: "גרף מגמת זמינות",
    keywords: [
      "מגמה",
      "מגמת זמינות",
      "גרף מגמה",
      "גרף נוכחות לאורך זמן",
      "מגמות",
      "שינוי זמינות",
    ],
    context: ["גרפים", "נתונים", "סטטיסטיקה"],
    description:
      "גרף מגמת זמינות מראה את אחוז הנוכחות והזמינות של היחידה לאורך זמן לפי טווח הימים שבחרת.",
    stepId: "attendance_trend",
  },
  {
    id: "status_distribution_kb",
    title: "גרף חלוקת סטטוסים",
    keywords: [
      "חלוקת סטטוסים",
      "עוגה",
      "דונאט",
      "גרף עוגה",
      "התפלגות סטטוסים",
      "סטטוסים היום",
    ],
    context: ["גרפים", "נתונים", "סטטיסטיקה"],
    description:
      "גרף חלוקת סטטוסים מציג את התפלגות השוטרים ביחידה לפי הסטטוסים השונים (משרד, חופשה, מחלה וכו') להיום.",
    stepId: "status_distribution",
  },
  {
    id: "age_distribution_kb",
    title: "גרף חתך גילאים",
    keywords: [
      "חתך גילאים",
      "גילאים",
      "גרף גילאים",
      "התפלגות גילאים",
      "גיל ממוצע",
    ],
    context: ["גרפים", "נתונים", "סטטיסטיקה"],
    description:
      "גרף חתך גילאים מציג את התפלגות המשרתים ביחידה לפי קבוצות גיל שונות, ומציג את הגיל הממוצע.",
    stepId: "age_distribution",
  },
  {
    id: "stats_comparison_kb",
    title: "גרף השוואת כוח אדם",
    keywords: [
      "השוואה",
      "השוואת כוח אדם",
      "השוואת כח אדם",
      "קדיחה",
      "drill-down",
      "מעבר בין רמות",
      "מחלקה למדור",
      "חוליה",
    ],
    context: ["גרפים", "נתונים", "סטטיסטיקה"],
    description:
      "גרף השוואת כוח אדם מאפשר להשוות את אחוזי הנוכחות והזמינות של יחידות משנה. לחיצה על יחידה תרד רמה (מחלקה -> מדור -> חוליה -> שוטר).",
    stepId: "stats_comparison",
  },
  {
    id: "bulk_update_kb",
    title: "עדכון נוכחות מרוכז",
    keywords: [
      "מרוכז",
      "גורף",
      "כולם",
      "עדכון מרוכז",
      "לסמן",
      "ביחד",
      "כמה שוטרים",
      "לדווח למספר אנשים",
    ],
    context: ["נוכחות", "דיווח", "יומן"],
    description:
      'לעדכון מרוכז, עבור למסך הנוכחות ולחץ על כפתור "עדכון מרוכז" בסרגל העליון (או בחר מספר שוטרים מהרשימה).',
    stepId: "bulk_update",
  },
  {
    id: "self_report_kb",
    title: "דיווח נוכחות אישי",
    keywords: [
      "עצמי",
      "אישי",
      "לדווח על עצמי",
      "שלי",
      "הנוכחות שלי",
      "איך אני מדווח",
    ],
    context: ["דיווח", "יומן"],
    description:
      'כדי לדווח נוכחות על עצמך במהירות, לחץ על "דיווח עצמי" בסרגל העליון של דף הנוכחות.',
    stepId: "self_report",
  },
  {
    id: "attendance_calendar_kb",
    title: "תצוגת לוח שנה",
    keywords: ["לוח שנה", "חודש", "יומן חודשי", "תצוגה חודשית", "פריסה חודשית"],
    context: ["תצוגה", "נוכחות", "זמן"],
    description:
      'באפשרותך לראות את נתוני הנוכחות בפריסה חודשית מלאה על ידי מעבר ל"לוח שנה" במסך הנוכחות.',
    stepId: "attendance_calendar",
  },
  {
    id: "broadcast_kb",
    title: "רשימת תפוצה (הודעות)",
    keywords: [
      "תפוצה",
      "הודעה לכולם",
      "לשלוח לכולם",
      "וואטסאפ מרוכז",
      "הודעה קבוצתית",
      "תפוצות",
    ],
    context: ["וואטסאפ", "הודעות", "שליחה"],
    description:
      'ניתן לשלוח הודעות מרוכזות לקבוצות או לכל היחידה בעזרת כפתור "רשימת תפוצה" בלוח הבקרה.',
    stepId: "dashboard_broadcast",
  },
  {
    id: "event_kb",
    title: "ניהול אירועים מיוחדים",
    keywords: [
      "אירוע",
      "תדריך",
      "כנס",
      "פעילות",
      "מיוחד",
      "מבצע",
      "לוז יחידתי",
    ],
    context: ["לוח שנה", "פעילות"],
    description:
      'ניתן ליצור אירועים יחידתיים ותדריכים בעזרת כפתור "אירוע" הממוקם בלוח הבקרה תחת מרכז הדוחות.',
    stepId: "dashboard_event",
  },
  {
    id: "appearance",
    title: "עיצוב וצבעים",
    keywords: [
      "צבע",
      "מראה",
      "עיצוב",
      "Theme",
      "אקצנט",
      "צבעים",
      "לילה",
      "יפה",
      "גופן",
      "פונט",
      "אישי",
      "התאמה",
      "כהה",
      "בהיר",
    ],
    context: ["מערכת", "שינוי", "נראות"],
    description:
      'ניתן לשנות את צבעי המערכת ואת ערכת הנושא דרך דף ההגדרות בלשונית "מראה ותצוגה".',
    stepId: "appearance_palette",
  },
  {
    id: "filters_modern",
    title: "סינון מתקדם",
    keywords: [
      "לסנן",
      "סינון",
      "פילטר",
      "חיפוש מתקדם",
      "לפי גיל",
      "גילאים",
      "טווח גיל",
      "מעמד",
      "קבע",
      "שחם",
      "מתנדב",
      "סטטוסים",
      "מחלקה",
      "מדור",
      "צוות",
      "נקה הכל",
      "החל סינון",
      "איך מסננים",
      "איפה הפילטר",
      "חיפוש שוטרים",
      "רשימה לפי",
      "קבוצה",
      "סיווג",
      "שירות",
      "סדיר",
      "מילואים",
      "אזרחים",
      "פנסיונרים",
    ],
    context: ["מערכת", "נתונים", "חיפוש", "מיון"],
    description:
      'מערכת הסינון החדשה מאפשרת לך לדייק את הנתונים המוצגים לפי מגוון קטגוריות. ניתן לסנן לפי יחידה ארגונית, סטטוס דיווח, מעמד השירות וטווח גילאים. חשוב לזכור ללחוץ על כפתור "החל סינון" בסיום הבחירה.',
    stepId: "dashboard_filters",
  },
  {
    id: "age_slider",
    title: "סינון לפי גיל",
    keywords: [
      "גיל",
      "גילאים",
      "בן כמה",
      "צעירים",
      "מבוגרים",
      "טווח",
      "סליידר",
      "גלילה",
      "שנים",
      "נולדו",
      "תאריך לידה",
      "ילידי",
      "בוגרים",
      "נוער",
      "מתחת לגיל",
      "מעל לגיל",
    ],
    context: ["חיפוש", "סינון", "מידע"],
    description:
      'הוספנו סליידר גילאים חדש בלשונית "גילאים" שבתוך מסך הסינון. ניתן לגרור את שני הקצוות כדי לקבוע טווח גילאים מדויק (למשל: 18 עד 25) ולראות רק את השוטרים המתאימים.',
    stepId: "dashboard_filters",
  },
  {
    id: "apply_logic",
    title: "החלת הסינון",
    keywords: [
      "לא מתעדכן",
      "לא עובד",
      "לא משתנה",
      "איך מאשרים",
      "אישור",
      "החלה",
      "עדכון",
      "למה זה לא זז",
      "לחצתי וכלום לא קרה",
    ],
    context: ["סינון", "באג", "שאלה"],
    description:
      'במערכת החדשה, הנתונים מתעדכנים רק לאחר לחיצה על כפתור "החל סינון" בתחתית מסך הסינון. זה מאפשר לך לבחור כמה קטגוריות יחד בצורה מרוכזת ומהירה.',
    stepId: "dashboard_filters",
  },
  {
    id: "full_tour",
    title: "סיור מודרך במערכת",
    keywords: [
      "tour",
      "TOUR",
      "סיור",
      "הדרכה",
      "מה יש",
      "איך עובד",
      "להכיר",
      "סיבוב",
      "הסבר",
      "תראה לי",
      "מה עושים",
      "מה האתר",
      "מה המערכת",
      "איך משתמשים",
      "חדש",
      "עזרה",
      "Help",
      "מדריך",
      "הסברים",
      "איפה מה",
    ],
    context: ["מערכת", "התחלה", "כללי", "הבנה"],
    description:
      "אשמח לעשות לך סיור מודרך! נראה את לוח הבקרה, ניהול הנוכחות, סידור העבודה וניהול העובדים.",
    stepId: "full_tour", // Managed by handleAction
  },
];

export function GlobalAiSupport() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isChatOpen, openChat, closeChat } = useChat();
  const { showAiSupport, setShowAiSupport } = useTheme();
  const { user } = useAuthContext();
  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isNearDrop, setIsNearDrop] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [showQuickMenu, setShowQuickMenu] = useState(false);

  const sanitizeChatMessage = (text: string) => {
    if (!text) return "";
    return text
      .replace(
        /[\u{1F300}-\u{1F9FF}]|[\u{1F600}-\u{1F64F}]|[\u{1F680}-\u{1F6FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]|[\u{1F1E6}-\u{1F1FF}]|🔒|📅|✈️|🏖️|🤒|📚|🛡️|👮|📋|🏢|💡|🤖|👋|🔄/gu,
        "",
      )
      .replace(/  +/g, " ");
  };

  const renderFormattedMessageText = (text: string) => {
    const clean = sanitizeChatMessage(text);
    const lines = clean.split("\n");

    return lines.map((line, lineIdx) => {
      const parts = line.split(/(\*\*.*?\*\*|\*.*?\*)/g);

      return (
        <React.Fragment key={lineIdx}>
          {parts.map((part, partIdx) => {
            if (
              part.startsWith("**") &&
              part.endsWith("**") &&
              part.length > 4
            ) {
              return (
                <strong
                  key={partIdx}
                  className="font-extrabold text-slate-900 dark:text-slate-50"
                >
                  {part.slice(2, -2)}
                </strong>
              );
            } else if (
              part.startsWith("*") &&
              part.endsWith("*") &&
              part.length > 2
            ) {
              return (
                <em
                  key={partIdx}
                  className="italic text-slate-600 dark:text-slate-300"
                >
                  {part.slice(1, -1)}
                </em>
              );
            }
            return part;
          })}
          {lineIdx < lines.length - 1 && <br />}
        </React.Fragment>
      );
    });
  };

  const getWelcomeMessage = () => ({
    id: "welcome",
    isBot: true,
    text: `שלום ${user?.first_name || user?.username || "משתמש"}!
אני עוזר הניווט והתמיכה של מערכת Nexus.

**שאלות בזמן אמת על נתוני נוכחות וכוח אדם (בהתאם להרשאות פיקודך):**
• *"מי לא נמצא היום?"*
• *"מי הקצינים שנמצאים היום?"*
• *"מי בחופשה בתאריך 05/08/2026?"*
• *"מי בחו"ל בתאריך 25.08.26?"*

**עזרה וניווט במערכת:**
• *"איך מייצאים דוחות לאקסל?"*
• *"איך משבצים משמרת?"*
• *"איך מפיקים דוח נוכחות?"*
• *"איך מעדכנים פרופיל?"*

*כל המידע מוגן ומסונן אוטומטית בהתאם לרמת הפיקוד וההרשאות שלך בלבד (כולל הרשאת מפקד מחליף).*`,
    timestamp: new Date().toISOString(),
  });

  const getStorageKey = () =>
    user?.id ? `ai_support_messages_${user.id}` : "ai_support_messages";

  const [messages, setMessages] = useState<Message[]>([]);

  // Load user specific messages & clean emojis from old stored messages
  useEffect(() => {
    if (isOpen) {
      const saved = localStorage.getItem(getStorageKey());
      if (saved) {
        try {
          const parsed: Message[] = JSON.parse(saved);
          const cleaned = parsed.map((m) => ({
            ...m,
            text: sanitizeChatMessage(m.text),
          }));
          setMessages(cleaned);
        } catch {
          setMessages([getWelcomeMessage()]);
        }
      } else {
        setMessages([getWelcomeMessage()]);
      }
    }
  }, [isOpen, user?.id]);

  const [isSingleStep, setIsSingleStep] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [hasMoved, setHasMoved] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const [currentTourIndex, setCurrentTourIndex] = useState<number>(() => {
    const saved = localStorage.getItem("active_tour_index");
    return saved ? parseInt(saved, 10) : -1;
  });
  const [showTourCompletion, setShowTourCompletion] = useState(false);

  useEffect(() => {
    const handleOpenSupport = () => {
      setIsOpen(true);
      setIsMinimized(false);
    };
    const handleNavigateToSettings = () => {
      navigate("/settings?tab=appearance");
    };
    window.addEventListener("open-ai-support", handleOpenSupport);
    window.addEventListener("navigate-to-settings", handleNavigateToSettings);
    return () => {
      window.removeEventListener("open-ai-support", handleOpenSupport);
      window.removeEventListener(
        "navigate-to-settings",
        handleNavigateToSettings,
      );
    };
  }, [navigate]);

  useEffect(() => {
    if (currentTourIndex >= 0) {
      const step = TOUR_STEPS[currentTourIndex];
      if (step) {
        localStorage.setItem("active_tour_index", currentTourIndex.toString());
        localStorage.setItem("active_tour_step_id", step.id);
        window.dispatchEvent(
          new CustomEvent("tour-step-changed", {
            detail: { index: currentTourIndex, stepId: step.id },
          }),
        );
      }
    } else {
      localStorage.removeItem("active_tour_index");
      localStorage.removeItem("active_tour_step_id");
      window.dispatchEvent(
        new CustomEvent("tour-step-changed", {
          detail: { index: -1, stepId: null },
        }),
      );
    }
  }, [currentTourIndex]);

  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    if (messages.length > 0) {
      localStorage.setItem(getStorageKey(), JSON.stringify(messages));
    }
  }, [messages]);

  const handleResetChat = () => {
    localStorage.removeItem(getStorageKey());
    setMessages([getWelcomeMessage()]);
    setShowSettingsMenu(false);
    toast.info("השיחה אופסה");
  };

  const handleShowWelcomeMessage = () => {
    setMessages((prev) => [
      ...prev,
      {
        ...getWelcomeMessage(),
        id: `welcome-${Date.now()}`,
      },
    ]);
    setShowSettingsMenu(false);
    setShowHistory(false);
  };

  // Auto open/close chat sidebar during guided tour if a step requires it
  useEffect(() => {
    if (currentTourIndex >= 0 && !isSingleStep) {
      const step = TOUR_STEPS[currentTourIndex];
      if (
        step?.id === "chat_status_step" ||
        step?.id === "group_message_step"
      ) {
        if (!isChatOpen) {
          openChat(null);
        }
      } else {
        if (isChatOpen) {
          closeChat();
        }
      }
    }
  }, [currentTourIndex, isSingleStep, isChatOpen, openChat, closeChat]);

  // --- SMART MATCHING ENGINE 2.0 ---
  // Auto-navigate during tour if step is on a different page or tab
  useEffect(() => {
    if (currentTourIndex >= 0 && !isSingleStep) {
      const step = TOUR_STEPS[currentTourIndex];
      if (step) {
        const needsNav = step.path.includes("?")
          ? location.pathname + location.search !== step.path
          : location.pathname !== step.path;

        if (needsNav) {
          navigate(step.path);
        }
      }
    }
  }, [
    currentTourIndex,
    isSingleStep,
    location.pathname,
    location.search,
    navigate,
  ]);

  const findMatches = (input: string) => {
    const text = input.toLowerCase().trim();
    if (!text) return [];

    // Filter out stop words (noise)
    const noiseWords = [
      "אני",
      "עושה",
      "שלי",
      "את",
      "איפה",
      "איך",
      "עושים",
      "רוצה",
      "לדעת",
      "לי",
      "לנו",
      "מתי",
      "כמה",
      "לשבוע",
      "הקרוב",
      "של",
      "בבקשה",
      "תגיד",
      "שלום",
      "היי",
      "אשמח",
      "צריך",
      "יכול",
      "מישהו",
      "אפשר",
      "מחפש",
    ];
    const cleanTokens = text
      .split(/\s+/)
      .filter((t) => !noiseWords.includes(t) && t.length > 1);

    const scoredMatches = KNOWLEDGE_BASE.map((item) => {
      let score = 0;

      // 1. Exact title match (Highest)
      if (text.includes(item.title.toLowerCase())) score += 100;

      // 2. Strong Keywords (High weight)
      item.keywords.forEach((k) => {
        if (text.includes(k.toLowerCase())) {
          score += 45; // Increased weight
          // Bonus for exact token match
          if (cleanTokens.includes(k.toLowerCase())) score += 25;
        }
      });

      // 3. Contextual overlap (Low weight)
      item.context.forEach((c) => {
        if (text.includes(c.toLowerCase())) score += 15;
      });

      // 4. Token overlap
      const matchingTokens = cleanTokens.filter(
        (t) =>
          item.keywords.some((k) => k.includes(t)) ||
          item.title.toLowerCase().includes(t),
      );
      if (matchingTokens.length > 0) score += matchingTokens.length * 20;

      return { ...item, score };
    });

    // Only return matches with significant score - Lowered threshold for more flexibility
    return scoredMatches
      .filter((m) => m.score >= 30)
      .sort((a, b) => b.score - a.score);
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!chatInput.trim()) return;
    const userMsg: Message = {
      id: Date.now().toString(),
      text: chatInput,
      isBot: false,
    };
    setMessages((prev) => [...prev, userMsg]);
    const currentInput = chatInput;
    setChatInput("");

    const q = currentInput.toLowerCase().trim();
    const workforceKeywords = [
      "מי לא נמצא",
      "מי נעדר",
      "נעדרים",
      "לא נמצאים",
      "מי בחופשה",
      "בחופשה",
      "חופש",
      "מי במחלה",
      "במחלה",
      "גימלים",
      'מי בחו"ל',
      "מי בחו''ל",
      "מי בחו״ל",
      'בחו"ל',
      "בחו''ל",
      "בחו״ל",
      "בחול",
      "חול",
      'חו"ל',
      "חו''ל",
      "חו״ל",
      "מי חסר",
      "מי יחסר",
      "מי לא יהיה",
      "מי נמצא",
      "נוכחים",
      "מי במשרד",
      "מי הקצינים",
      "קצינים",
      "מי הנגדים",
      "נגדים",
      "מי השוטרים",
      "מי בצוות",
      "מי אצלי",
      "היום",
      "מחר",
      "אתמול",
      "בתאריך",
    ];

    const isWorkforceQuery =
      workforceKeywords.some((k) => q.includes(k)) ||
      /\d{1,2}[\.\/-]\d{1,2}/.test(q);

    if (isWorkforceQuery) {
      try {
        const res = await apiClient.post("/ai/query", { query: currentInput });
        if (res.data && res.data.answer) {
          setMessages((prev) => [
            ...prev,
            {
              id: Date.now().toString(),
              text: res.data.answer,
              isBot: true,
            },
          ]);
          return;
        }
      } catch (err) {
        console.warn(
          "AI backend query failed, falling back to scoped context",
          err,
        );
      }

      // Smart Client-Side Fallback scoped strictly by user permissions and command level
      const isTempCommander = user?.is_temp_commander;
      const isAdmin = user?.is_admin;

      let scopeName = "כלל היחידה";
      if (!isAdmin) {
        if (user?.team_name) {
          scopeName = `חוליית ${user.team_name}`;
        } else if (user?.section_name) {
          scopeName = `מדור ${user.section_name}`;
        } else if (user?.department_name) {
          scopeName = `מחלקת ${user.department_name}`;
        } else {
          scopeName = "הצוות הרלוונטי בלבד";
        }
      }

      // Date parsing
      let targetDateStr = "היום";
      const dateMatch = q.match(
        /(\d{1,2})[\.\/-](\d{1,2})(?:[\.\/-](\d{2,4}))?/,
      );
      if (dateMatch) {
        const d = dateMatch[1].padStart(2, "0");
        const m = dateMatch[2].padStart(2, "0");
        let y = dateMatch[3] || "2026";
        if (y.length === 2) y = "20" + y;
        targetDateStr = `${d}/${m}/${y}`;
      } else if (q.includes("מחר")) {
        targetDateStr = "מחר";
      } else if (q.includes("אתמול")) {
        targetDateStr = "אתמול";
      }

      const tempBadge = isTempCommander ? " [הרשאת מפקד מחליף 🔄]" : "";
      const header = `🔒 **מידע מורשה עבור: ${scopeName}**${tempBadge}\n📅 **תאריך:** ${targetDateStr}\n`;

      const fallbackText = `${header}\nℹ️ **לא נמצאו עובדים במערכת המתאימים לחיפוש זה.**\n\n*נכון לעכשיו לא קיימים במערכת עובדים המשובצים בנתוני הפיקוד והתאריך המבוקשים.*`;

      setMessages((prev) => [
        ...prev,
        {
          id: Date.now().toString(),
          text: fallbackText,
          isBot: true,
        },
      ]);
      return;
    }

    setTimeout(() => {
      const matches = findMatches(q);

      // logic for " Grey Area" - if top match is not dominant, show suggestions
      const topMatch = matches[0];
      const isDominant =
        topMatch && (!matches[1] || topMatch.score > matches[1].score + 35);

      if (isDominant) {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now().toString(),
            text: topMatch.description,
            isBot: true,
            action: { label: "קח אותי לשם", stepId: topMatch.stepId },
          },
        ]);
      } else if (matches.length > 0) {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now().toString(),
            text: "מצאתי כמה דברים שקשורים לבקשה שלך. למה התכוונת?",
            isBot: true,
            suggestions: matches
              .slice(0, 4)
              .map((m) => ({ label: m.title, stepId: m.stepId })),
          },
        ]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now().toString(),
            text: 'תוכל לשאול אותי על נוכחות והיעדרויות (למשל: "מי לא נמצא היום?", "מי הקצינים שנמצאים היום?") או על תכונות המערכת (משמרות, דוחות, הוספת עובד).',
            isBot: true,
          },
        ]);
      }
    }, 600);
  };

  const handleAction = (stepId: string) => {
    if (stepId === "full_tour") {
      setIsSingleStep(false);
      setIsOpen(false);
      const firstStep = TOUR_STEPS[0];
      const needsNav = firstStep.path.includes("?")
        ? location.pathname + location.search !== firstStep.path
        : location.pathname !== firstStep.path;

      if (needsNav) {
        navigate(firstStep.path);
        setTimeout(() => setCurrentTourIndex(0), 500);
      } else {
        setCurrentTourIndex(0);
      }
      return;
    }

    const stepIdx = TOUR_STEPS.findIndex((s) => s.id === stepId);
    if (stepIdx >= 0) {
      setIsSingleStep(true);
      setIsOpen(false);
      const step = TOUR_STEPS[stepIdx];
      const needsNav = step.path.includes("?")
        ? location.pathname + location.search !== step.path
        : location.pathname !== step.path;

      if (needsNav) {
        navigate(step.path);
        setTimeout(() => setCurrentTourIndex(stepIdx), 500);
      } else {
        setCurrentTourIndex(stepIdx);
      }
    }
  };

  // The "סיור במערכת" buttons and the first-visit card start the full tour
  const handleActionRef = useRef(handleAction);
  useEffect(() => {
    handleActionRef.current = handleAction;
  });
  useEffect(() => {
    const start = () => handleActionRef.current("full_tour");
    window.addEventListener(SYSTEM_TOUR_EVENT, start);
    return () => window.removeEventListener(SYSTEM_TOUR_EVENT, start);
  }, []);

  const handleCloseSpotlight = () => {
    setCurrentTourIndex(-1);
    setIsOpen(true);
    if (isChatOpen) {
      closeChat();
    }
  };

  const isMessagesTab =
    (location.pathname === "/messaging" || location.pathname === "/feedback") &&
    (new URLSearchParams(location.search).get("tab") === "messages" ||
      !new URLSearchParams(location.search).get("tab"));

  return (
    <>
      <TourGuideOverlay
        steps={TOUR_STEPS}
        currentStepIndex={currentTourIndex}
        isActive={currentTourIndex >= 0 || showTourCompletion}
        showCompletion={showTourCompletion}
        onCloseCompletion={() => {
          setShowTourCompletion(false);
          setCurrentTourIndex(-1);
          localStorage.removeItem("active_tour_index");
        }}
        onNext={() => {
          if (isSingleStep) {
            handleCloseSpotlight();
          } else if (currentTourIndex === TOUR_STEPS.length - 1) {
            setShowTourCompletion(true);
          } else {
            setCurrentTourIndex((i) => i + 1);
          }
        }}
        onPrev={() => setCurrentTourIndex((i) => i - 1)}
        isSingleStep={isSingleStep}
        onClose={handleCloseSpotlight}
      />

      {showAiSupport && (
        <>
          {/* Floating AI Button */}

          <motion.div
            key={`fab-container-${isOpen}-${isMinimized}-${resetKey}`}
            drag
            dragConstraints={false}
            dragElastic={0.15}
            dragMomentum={false}
            onDragStart={() => setIsDragging(true)}
            onDrag={(_, info) => {
              // Check if near any screen edge (within 60px)
              const nearLeft = info.point.x < 60;
              const nearRight = info.point.x > window.innerWidth - 60;
              const nearTop = info.point.y < 60;
              const nearBottom = info.point.y > window.innerHeight - 60;
              setIsNearDrop(nearLeft || nearRight || nearTop || nearBottom);
            }}
            onDragEnd={(_, info) => {
              setIsDragging(false);
              setIsNearDrop(false);

              // Check if dragged off any screen edge
              const offLeft = info.point.x < 0;
              const offRight = info.point.x > window.innerWidth;
              const offTop = info.point.y < 0;
              const offBottom = info.point.y > window.innerHeight;
              const isOffScreen = offLeft || offRight || offTop || offBottom;

              // Also check if near any edge (within 40px) for a generous feel
              const nearLeft = info.point.x < 40;
              const nearRight = info.point.x > window.innerWidth - 40;
              const nearTop = info.point.y < 40;
              const nearBottom = info.point.y > window.innerHeight - 40;
              const isNearEdge = nearLeft || nearRight || nearTop || nearBottom;

              if (isOffScreen || isNearEdge) {
                setShowAiSupport(false);
                toast.info("כפתור הסיוע הוסתר", {
                  description:
                    "כדי להחזיר אותו, עבור להגדרות → נראות → כפתור סיוע AI",
                  position: "top-center",
                  duration: 8000,
                  action: {
                    label: "פתח הגדרות",
                    onClick: () => {
                      window.dispatchEvent(
                        new CustomEvent("navigate-to-settings"),
                      );
                    },
                  },
                });
              } else {
                if (
                  Math.abs(info.offset.x) > 20 ||
                  Math.abs(info.offset.y) > 20
                ) {
                  setHasMoved(true);
                }
              }
            }}
            className={cn(
              "global-ai-support-btn fixed left-4 lg:left-5 z-[80] flex flex-col items-center gap-2",
              "bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-6",
              (isMessagesTab ||
                (isOpen && !isMinimized) ||
                (currentTourIndex >= 0 &&
                  TOUR_STEPS[currentTourIndex]?.path === location.pathname)) &&
                "hidden",
            )}
          >
            <AnimatePresence>
              {hasMoved && (
                <motion.button
                  initial={{ opacity: 0, scale: 0 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setHasMoved(false);
                    setResetKey((k) => k + 1);
                  }}
                  className="w-8 h-8 bg-white dark:bg-slate-800 text-primary rounded-full flex items-center justify-center border border-border/50 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors pointer-events-auto"
                  title="החזר למקום מקורי"
                >
                  <RotateCcw className="w-4 h-4" />
                </motion.button>
              )}
            </AnimatePresence>

            {/* Quick Select Menu */}
            <AnimatePresence>
              {showQuickMenu && !isDragging && (
                <motion.div
                  initial={{ opacity: 0, y: 12, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 12, scale: 0.9 }}
                  transition={{ type: "spring", stiffness: 400, damping: 28 }}
                  className="absolute bottom-16 left-0 w-56 flex flex-col gap-2 pointer-events-auto z-[250]"
                >
                  {/* Commander Chat */}
                  <motion.button
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.06 }}
                    onClick={() => {
                      setShowQuickMenu(false);
                      openChat();
                    }}
                    className="flex items-center gap-3 w-full px-3.5 py-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-750 hover:bg-slate-900 dark:hover:bg-slate-800 hover:border-blue-500/60 transition-all group text-right active:scale-[0.98]"
                  >
                    <div className="w-8 h-8 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-500 group-hover:bg-blue-500 group-hover:text-white flex items-center justify-center shrink-0 group-hover:scale-105 transition-all">
                      <Users className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-800 dark:text-slate-100 group-hover:text-white transition-colors">
                        צ'אט מפקדים
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 group-hover:text-slate-300 font-medium transition-colors">
                        תקשורת פנים-יחידתית
                      </p>
                    </div>
                  </motion.button>

                  {/* AI Support */}
                  <motion.button
                    initial={{ opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.12 }}
                    onClick={() => {
                      setShowQuickMenu(false);
                      setIsOpen(true);
                      setIsMinimized(false);
                    }}
                    className="flex items-center gap-3 w-full px-3.5 py-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-750 hover:bg-slate-900 dark:hover:bg-slate-800 hover:border-amber-500/60 transition-all group text-right active:scale-[0.98]"
                  >
                    <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 group-hover:bg-amber-500 group-hover:text-white flex items-center justify-center shrink-0 group-hover:scale-105 transition-all">
                      <MessageSquare className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-black text-slate-800 dark:text-slate-100 group-hover:text-white transition-colors">
                        צ'אט תמיכה
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 group-hover:text-slate-300 font-medium transition-colors">
                        עזרה וניווט במערכת
                      </p>
                    </div>
                  </motion.button>
                </motion.div>
              )}
            </AnimatePresence>

            <motion.button
              whileHover={{ scale: isDragging ? 1 : 1.1 }}
              whileTap={{ scale: 0.9 }}
              animate={
                isNearDrop
                  ? { scale: 0.7, opacity: 0.5 }
                  : { scale: 1, opacity: 1 }
              }
              transition={{ type: "spring", stiffness: 400, damping: 25 }}
              onClick={() => {
                if (!isDragging) {
                  setShowQuickMenu((prev) => !prev);
                }
              }}
              className={cn(
                "w-11 h-11 rounded-full text-primary-foreground flex items-center justify-center cursor-grab active:cursor-grabbing pointer-events-auto transition-colors",
                showQuickMenu ? "bg-slate-700 dark:bg-slate-600" : "bg-primary",
              )}
              title="גרור לקצה המסך כדי להסתיר"
            >
              <motion.div
                animate={{ rotate: showQuickMenu ? 45 : 0 }}
                transition={{ type: "spring", stiffness: 400, damping: 25 }}
              >
                <HelpCircle className="w-5 h-5" />
              </motion.div>
            </motion.button>
          </motion.div>
        </>
      )}

      <AnimatePresence>
        {isOpen && !isMinimized && (
          <>
            {/* Backdrop for mobile */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsOpen(false)}
              className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[150] sm:hidden"
            />

            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="fixed inset-x-4 bottom-4 sm:bottom-6 sm:left-6 sm:right-auto sm:inset-x-auto w-auto sm:w-[380px] h-[calc(100dvh-32px)] sm:h-[600px] bg-white dark:bg-slate-900 rounded-[2.5rem] shadow-2xl z-[200] flex flex-col border border-border overflow-hidden text-right"
              style={{ direction: "rtl" }}
            >
              <div
                onDoubleClick={() => setIsMinimized(true)}
                className="p-5 bg-white dark:bg-slate-900 border-b border-border/40 text-foreground flex items-center justify-between cursor-pointer relative z-10"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center">
                    <HelpCircle className="w-4 h-4 text-primary" />
                  </div>
                  <h3 className="font-black text-xs uppercase text-slate-800 dark:text-slate-100">
                    צ'אט תמיכה
                  </h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={handleShowWelcomeMessage}
                    className="p-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    title="הצג הודעת הסבר"
                  >
                    <HelpCircle className="w-4 h-4" />
                  </button>
                  <div className="relative">
                    <button
                      onClick={() => setShowSettingsMenu(!showSettingsMenu)}
                      className="p-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      title="הגדרות צ'אט"
                    >
                      <Cog className="w-4 h-4" />
                    </button>

                    {showSettingsMenu && (
                      <>
                        <div
                          className="fixed inset-0 z-40"
                          onClick={() => setShowSettingsMenu(false)}
                        />
                        <div className="absolute left-0 mt-2 w-48 bg-white dark:bg-slate-800 rounded-2xl shadow-xl border border-border p-1.5 z-50 flex flex-col gap-1">
                          <button
                            onClick={() => {
                              setShowHistory(!showHistory);
                              setShowSettingsMenu(false);
                            }}
                            className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/50 rounded-xl transition-colors text-right w-full"
                          >
                            <History className="w-4 h-4 text-slate-400" />
                            <span>
                              {showHistory ? "חזור לצ'אט" : "היסטוריית חיפושים"}
                            </span>
                          </button>
                          <button
                            onClick={handleResetChat}
                            className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/20 rounded-xl transition-colors text-right w-full"
                          >
                            <Trash2 className="w-4 h-4" />
                            <span>איפוס שיחה</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                  <button
                    onClick={() => setIsOpen(false)}
                    className="p-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 relative overflow-hidden bg-slate-50/50 dark:bg-slate-800/30">
                {showHistory ? (
                  <div className="h-full overflow-y-auto p-5 space-y-2 no-scrollbar">
                    <div className="flex items-center justify-between mb-4">
                      <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest">
                        חיפושים אחרונים
                      </h4>
                      <button
                        onClick={() => setShowHistory(false)}
                        className="text-[10px] font-semibold text-primary bg-primary/10 px-2 py-1 rounded-lg"
                      >
                        חזור לצ'אט
                      </button>
                    </div>
                    {messages.filter((m) => !m.isBot).length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-10 opacity-40">
                        <History className="w-8 h-8 mb-2" />
                        <p className="text-xs font-bold text-center">
                          אין היסטוריית חיפושים עדיין
                        </p>
                      </div>
                    ) : (
                      [...messages]
                        .reverse()
                        .filter((m) => !m.isBot)
                        .map((msg, idx) => (
                          <div
                            key={`${msg.id}-${idx}`}
                            onClick={() => {
                              setChatInput(msg.text);
                              setShowHistory(false);
                            }}
                            className="p-3 bg-white dark:bg-slate-800 rounded-xl shadow-sm text-xs font-bold text-slate-700 dark:text-slate-300 cursor-pointer hover:bg-primary/10 dark:hover:bg-slate-700 border border-border/50 flex justify-between items-center group transition-colors"
                          >
                            <span className="truncate pl-2">{msg.text}</span>
                            <History className="w-3.5 h-3.5 text-slate-400 group-hover:text-primary opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                          </div>
                        ))
                    )}
                  </div>
                ) : (
                  <div className="h-full overflow-y-auto p-5 space-y-4 no-scrollbar text-right">
                    {messages.map((msg) => (
                      <div key={msg.id} className="flex flex-col gap-2">
                        <div
                          className={cn(
                            "p-4 rounded-[1.5rem] text-[12px] font-medium shadow-sm text-right leading-relaxed",
                            msg.isBot
                              ? "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 ml-8 mr-0 rounded-tl-none border border-border/50"
                              : "bg-primary/15 dark:bg-primary/25 border border-primary/30 text-slate-800 dark:text-slate-100 mr-8 ml-0 rounded-tr-none shadow-sm text-left font-bold",
                          )}
                          style={msg.isBot ? {} : { direction: "ltr" }}
                        >
                          {renderFormattedMessageText(msg.text)}
                        </div>
                        {msg.isBot && msg.action && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="mr-8 ml-0 self-start border-emerald-200 text-emerald-600 h-9 gap-2 hover:bg-emerald-50 dark:hover:bg-emerald-950"
                            onClick={() => handleAction(msg.action!.stepId)}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            {msg.action.label}
                          </Button>
                        )}
                        {msg.isBot && msg.suggestions && (
                          <div className="mr-8 ml-0 flex flex-col gap-2">
                            {msg.suggestions.map((s, idx) => (
                              <Button
                                key={idx}
                                variant="outline"
                                size="sm"
                                className="border-primary/20 text-primary h-9 justify-start gap-2 hover:bg-primary/10 dark:hover:bg-primary/20"
                                onClick={() => handleAction(s.stepId)}
                              >
                                <HelpCircle className="w-3.5 h-3.5" />
                                {s.label}
                              </Button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                    <div ref={chatEndRef} />
                  </div>
                )}
              </div>

              <div className="p-5 border-t border-border bg-white dark:bg-slate-900">
                <form
                  onSubmit={handleSend}
                  className="flex gap-2 bg-slate-100 dark:bg-slate-800 p-2 rounded-2xl"
                >
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="שאל אותי משהו..."
                    className="flex-grow bg-transparent border-none text-slate-800 dark:text-slate-100 text-xs font-bold px-3 focus:ring-0 text-right"
                    style={{ direction: "rtl" }}
                  />
                  <button
                    type="submit"
                    className="w-10 h-10 bg-primary/20 hover:bg-primary/30 text-primary border border-primary/30 rounded-xl flex items-center justify-center transition-all"
                  >
                    <Send className="w-4 h-4 transform rotate-180" />
                  </button>
                </form>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isDragging && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.8, x: "-50%" }}
            animate={{ opacity: 1, y: 0, scale: 1, x: "-50%" }}
            exit={{ opacity: 0, y: 50, scale: 0.8, x: "-50%" }}
            className={cn(
              "fixed bottom-8 left-1/2 z-[200] flex flex-col items-center gap-1.5 px-6 py-3 rounded-full border backdrop-blur-lg shadow-lg transition-all duration-200 pointer-events-none",
              isNearDrop
                ? "bg-red-500/20 border-red-500/50 shadow-red-500/10 scale-110"
                : "bg-background/80 border-border/60 shadow-black/5",
            )}
          >
            <Trash2
              className={cn(
                "w-5 h-5 transition-transform duration-200",
                isNearDrop
                  ? "text-red-500 scale-120 rotate-12"
                  : "text-muted-foreground",
              )}
            />
            <span
              className={cn(
                "text-[10px] font-black tracking-wider transition-colors duration-200",
                isNearDrop ? "text-red-500" : "text-muted-foreground",
              )}
            >
              גרור לכאן להסתרה
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
