import type { ChatMessage, Presence } from "./chatApi";

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

const daysAgo = (date: Date) => {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((start(new Date()) - start(date)) / 86_400_000);
};

export const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });

const formatDate = (date: Date) =>
  date.toLocaleDateString("he-IL", {
    day: "numeric",
    month: "long",
    year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
  });

/** Heading above the messages of one day */
export const formatDay = (iso: string) => {
  const date = new Date(iso);
  const ago = daysAgo(date);
  if (ago <= 0) return "היום";
  if (ago === 1) return "אתמול";
  if (ago < 7) return date.toLocaleDateString("he-IL", { weekday: "long" });
  return formatDate(date);
};

/** Short time for the conversation list */
export const formatListTime = (iso: string) => {
  const date = new Date(iso);
  const ago = daysAgo(date);
  if (ago <= 0) return formatTime(iso);
  if (ago === 1) return "אתמול";
  if (ago < 7) return date.toLocaleDateString("he-IL", { weekday: "long" });
  return date.toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "2-digit" });
};

export const formatPresence = (presence: Presence): string => {
  if (presence.is_typing) return "כותב/ת הודעה...";
  if (presence.is_online) {
    if (presence.chat_status === "busy") return "עסוק/ה";
    if (presence.chat_status === "away") return "לא ליד המחשב";
    if (presence.chat_status === "custom" && presence.chat_status_custom) return presence.chat_status_custom;
    return "מחובר/ת";
  }
  if (!presence.last_seen_at) return "";
  const ago = daysAgo(new Date(presence.last_seen_at));
  const time = formatTime(presence.last_seen_at);
  if (ago <= 0) return `פעילות אחרונה היום ב-${time}`;
  if (ago === 1) return `פעילות אחרונה אתמול ב-${time}`;
  return `פעילות אחרונה ב-${formatDate(new Date(presence.last_seen_at))}`;
};

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("");

const GROUP_WINDOW_MS = 5 * 60_000;

export interface ThreadItem {
  message: ChatMessage;
  /** Set on the first message of a day */
  day: string | null;
  /** Continues the previous bubble of the same sender */
  joined: boolean;
}

export function toThreadItems(messages: ChatMessage[]): ThreadItem[] {
  return messages.map((message, index) => {
    const previous = messages[index - 1];
    const date = new Date(message.created_at);
    const newDay = !previous || dayKey(new Date(previous.created_at)) !== dayKey(date);
    return {
      message,
      day: newDay ? formatDay(message.created_at) : null,
      joined:
        !newDay &&
        previous.is_own === message.is_own &&
        !message.title &&
        date.getTime() - new Date(previous.created_at).getTime() < GROUP_WINDOW_MS,
    };
  });
}
