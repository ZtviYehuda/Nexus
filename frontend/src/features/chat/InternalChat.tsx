/**
 * Internal messages: the list of conversations next to the open one.
 *
 * The open conversation lives in the address (`contact_id`), so notifications can link to
 * it and the phone's back button returns to the list. On phones the thread covers the
 * whole screen, like any chat app.
 */
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { MessageSquare } from "lucide-react";
import { useChat } from "@/context/ChatContext";
import { chatApi, isPerson, type ChatPerson, type Conversation } from "./chatApi";
import { ConversationList } from "./ConversationList";
import { MessageThread } from "./MessageThread";
import { usePolling } from "./usePolling";

const CONVERSATIONS_INTERVAL = 8_000;
const PHONE = "(max-width: 767px)";

function useIsPhone() {
  const [isPhone, setIsPhone] = useState(() => window.matchMedia(PHONE).matches);
  useEffect(() => {
    const media = window.matchMedia(PHONE);
    const update = () => setIsPhone(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return isPhone;
}

/** The part of the screen above the keyboard. iOS does not shrink the page for it. */
function useVisibleArea(active: boolean): CSSProperties {
  const [area, setArea] = useState<CSSProperties>({ top: 0, height: "100dvh" });
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    const update = () => setArea({ top: viewport.offsetTop, height: viewport.height });
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [active]);
  return area;
}

const unknownPerson = (id: string): ChatPerson => ({
  id,
  user_id: null,
  name: "משתמש לא פעיל",
  subtitle: "",
  is_support: false,
  is_active: false,
  has_account: false,
  is_online: false,
  chat_status: "offline",
  chat_status_custom: null,
  last_seen_at: null,
});

export function InternalChat({ onActivity }: { onActivity: () => void }) {
  const { openGroupModal } = useChat();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("contact_id");
  const isPhone = useIsPhone();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [contacts, setContacts] = useState<ChatPerson[]>([]);
  const [loadedConversations, setLoadedConversations] = useState(false);
  const [loadedContacts, setLoadedContacts] = useState(false);
  const [offline, setOffline] = useState(false);

  const loadConversations = useCallback(async () => {
    try {
      setConversations(await chatApi.conversations());
      setLoadedConversations(true);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);
  usePolling(loadConversations, CONVERSATIONS_INTERVAL, "conversations");
  usePolling(
    async () => {
      try {
        setContacts(await chatApi.contacts());
        setLoadedContacts(true);
      } catch {
        setOffline(true);
      }
    },
    60_000,
    "contacts",
  );

  const person = useMemo(() => {
    if (!selectedId) return null;
    const known =
      conversations.find((c) => c.other_id === selectedId || isPerson(c.partner, selectedId))?.partner ??
      contacts.find((c) => isPerson(c, selectedId));
    if (known) return known;
    return loadedConversations && loadedContacts ? unknownPerson(selectedId) : null;
  }, [selectedId, conversations, contacts, loadedConversations, loadedContacts]);

  const select = (id: string) => {
    // On a phone every opened thread is a step the back button can undo
    setSearchParams({ tab: "messages", contact_id: id }, { replace: !isPhone || Boolean(selectedId) });
  };
  const close = () => setSearchParams({ tab: "messages" }, { replace: true });

  const handleActivity = useCallback(() => {
    void loadConversations();
    onActivity();
  }, [loadConversations, onActivity]);

  const covering = isPhone && Boolean(person);
  const area = useVisibleArea(covering);

  // Opening a thread marks it as read on the server; show that without waiting for the next poll
  const shown = person
    ? conversations.map((c) => (isPerson(person, c.other_id) && c.unread_count ? { ...c, unread_count: 0 } : c))
    : conversations;

  const thread = person && (
    <MessageThread key={person.id} person={person} onBack={isPhone ? close : undefined} onActivity={handleActivity} />
  );

  return (
    <section
      dir="rtl"
      aria-label="הודעות פנימיות"
      className="flex flex-1 min-h-0 bg-card rounded-xl border border-border/70 overflow-hidden"
    >
      <div className="w-full md:w-[300px] lg:w-[340px] shrink-0 min-h-0 md:border-l md:border-border/70">
        <ConversationList
          conversations={shown}
          contacts={contacts}
          loading={!loadedConversations}
          offline={offline}
          selectedId={selectedId}
          onSelect={select}
          onGroupMessage={openGroupModal}
        />
      </div>

      {isPhone
        ? thread &&
          createPortal(
            <div
              className="fixed inset-x-0 z-[140] bg-(--card) pt-[env(safe-area-inset-top)] [--chat-safe-bottom:env(safe-area-inset-bottom)]"
              style={area}
            >
              {thread}
            </div>,
            document.body,
          )
        : (
          <div className="flex-1 min-w-0 min-h-0">
            {thread || (
              <div className="h-full flex flex-col items-center justify-center text-center px-6">
                <MessageSquare className="w-6 h-6 text-muted-foreground/60 mb-3" strokeWidth={1.5} aria-hidden="true" />
                <p className="text-[13px] font-medium text-foreground">בחר שיחה מהרשימה</p>
                <p className="text-xs text-muted-foreground mt-0.5">אפשר גם לחפש אדם ולכתוב לו הודעה חדשה</p>
              </div>
            )}
          </div>
        )}
    </section>
  );
}
