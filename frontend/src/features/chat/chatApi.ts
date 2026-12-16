import apiClient from "@/config/api.client";
import { isSameContactId, isSupportAlias } from "@/features/feedback/feedbackUtils";

export interface Presence {
  is_online: boolean;
  chat_status: string;
  chat_status_custom: string | null;
  last_seen_at: string | null;
  is_typing?: boolean;
}

export interface ChatPerson extends Presence {
  id: string;
  user_id: string | null;
  name: string;
  subtitle: string;
  is_support: boolean;
  /** Can still receive messages */
  is_active: boolean;
  /** Can log in and read them */
  has_account: boolean;
}

export interface Conversation {
  other_id: string;
  partner: ChatPerson;
  last_message_id: number;
  /** Only for system notices and group messages */
  title: string | null;
  description: string;
  is_own: boolean;
  created_at: string;
  unread_count: number;
}

export interface ChatMessage {
  /** Negative while the message has not reached the server */
  id: number;
  title: string | null;
  description: string;
  created_at: string;
  read_at: string | null;
  is_own: boolean;
  status?: "sending" | "failed";
}

/** One entry of /employees/chat-contacts: an employee or user card with chat details added */
interface ContactRecord extends Partial<Presence> {
  id: string | number;
  user_id?: string | number | null;
  employee_number: string;
  first_name?: string;
  last_name?: string;
  rank?: string;
  is_active?: boolean;
  display_name?: string;
  subtitle?: string;
  is_support?: boolean;
  has_account?: boolean;
}

export const MESSAGES_PAGE = 50;
export const MAX_MESSAGE_LENGTH = 4000;

const conversationUrl = (id: string) => `/notifications/messages/conversation/${encodeURIComponent(id)}`;

export const chatApi = {
  async conversations(): Promise<Conversation[]> {
    return (await apiClient.get("/notifications/messages")).data;
  },

  async contacts(): Promise<ChatPerson[]> {
    const { data } = await apiClient.get<ContactRecord[]>("/employees/chat-contacts");
    return data
      .filter((contact) => contact.is_active)
      .map((contact) => ({
        id: String(contact.id),
        user_id: contact.user_id ? String(contact.user_id) : null,
        name:
          contact.display_name ||
          `${contact.first_name || ""} ${contact.last_name || ""}`.trim() ||
          String(contact.employee_number),
        subtitle: contact.subtitle || contact.rank || "",
        is_support: Boolean(contact.is_support),
        is_active: true,
        has_account: Boolean(contact.has_account ?? contact.user_id),
        is_online: Boolean(contact.is_online),
        chat_status: contact.chat_status || "offline",
        chat_status_custom: contact.chat_status_custom ?? null,
        last_seen_at: contact.last_seen_at ?? null,
      }));
  },

  async messages(partnerId: string, beforeId?: number): Promise<ChatMessage[]> {
    const params = { limit: MESSAGES_PAGE, before_id: beforeId };
    return (await apiClient.get(conversationUrl(partnerId), { params })).data;
  },

  async send(partnerId: string, text: string): Promise<ChatMessage> {
    const { data } = await apiClient.post("/notifications/send", { recipient_id: partnerId, description: text });
    return data.data[0];
  },

  async presence(partnerId: string, isTyping: boolean): Promise<Presence> {
    const body = { recipient_id: partnerId, is_typing: isTyping };
    return (await apiClient.post("/employees/chat/heartbeat", body)).data.recipient;
  },
};

export const isPerson = (person: ChatPerson, id: string) =>
  isSameContactId(person.id, id) ||
  Boolean(person.user_id && isSameContactId(person.user_id, id)) ||
  (person.is_support && isSupportAlias(id));
