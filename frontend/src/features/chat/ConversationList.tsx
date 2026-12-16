import { useMemo, useState, type ReactNode } from "react";
import { ArrowRight, LifeBuoy, Search, SquarePen, Users, X } from "lucide-react";
import { dashboardStyles } from "@/components/dashboard/DashboardCard";
import { cn } from "@/lib/utils";
import { isPerson, type ChatPerson, type Conversation } from "./chatApi";
import { formatListTime, formatPresence, initials } from "./chatFormat";

export function ChatAvatar({ person, size = "md" }: { person: ChatPerson; size?: "sm" | "md" }) {
  return (
    <span className="relative shrink-0">
      <span
        aria-hidden="true"
        className={cn(
          "rounded-full flex items-center justify-center font-medium select-none",
          size === "md" ? "w-10 h-10 text-[13px]" : "w-9 h-9 text-xs",
          person.is_support ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
        )}
      >
        {person.is_support ? <LifeBuoy className="w-[18px] h-[18px]" /> : initials(person.name)}
      </span>
      {person.is_online && (
        <span
          title={formatPresence(person)}
          className={cn(
            "absolute bottom-0 left-0 w-2.5 h-2.5 rounded-full ring-2 ring-(--card)",
            person.chat_status === "busy" ? "bg-rose-500" : person.chat_status === "away" ? "bg-amber-500" : "bg-emerald-500",
          )}
        />
      )}
    </span>
  );
}

/** Title the group message dialog gives every message; the text itself says more */
const GROUP_TITLE = "הודעה קבוצתית";

interface RowProps {
  person: ChatPerson;
  selected: boolean;
  onClick: () => void;
  time?: string;
  preview: ReactNode;
  unread?: number;
}

function Row({ person, selected, onClick, time, preview, unread = 0 }: RowProps) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        aria-current={selected || undefined}
        className={cn(
          "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-right transition-colors cursor-pointer",
          dashboardStyles.focusRing,
          selected ? "bg-primary/[0.09]" : "hover:bg-muted/60",
        )}
      >
        <ChatAvatar person={person} />
        <span className="flex-1 min-w-0">
          <span className="flex items-baseline justify-between gap-2">
            <span className={cn("text-[13px] leading-5 text-foreground truncate", unread ? "font-semibold" : "font-medium")}>
              {person.name}
            </span>
            {time && (
              <span className={cn("text-[11px] tabular-nums shrink-0", unread ? "text-primary" : "text-muted-foreground")}>
                {time}
              </span>
            )}
          </span>
          <span className="flex items-center justify-between gap-2">
            <span className={cn("text-xs leading-5 truncate", unread ? "text-foreground" : "text-muted-foreground")}>
              {preview}
            </span>
            {unread > 0 && (
              <span
                aria-label={`${unread} הודעות שלא נקראו`}
                className="h-[18px] min-w-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[11px] font-medium tabular-nums flex items-center justify-center shrink-0"
              >
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  );
}

const SectionLabel = ({ children }: { children: ReactNode }) => (
  <h3 className="px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground">{children}</h3>
);

interface ConversationListProps {
  conversations: Conversation[];
  contacts: ChatPerson[];
  loading: boolean;
  offline: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onGroupMessage: () => void;
}

export function ConversationList({
  conversations,
  contacts,
  loading,
  offline,
  selectedId,
  onSelect,
  onGroupMessage,
}: ConversationListProps) {
  const [search, setSearch] = useState("");
  const [choosing, setChoosing] = useState(false);

  const query = search.trim().toLowerCase();
  const matches = (person: ChatPerson) => !query || `${person.name} ${person.subtitle}`.toLowerCase().includes(query);

  const sortedContacts = useMemo(
    () =>
      [...contacts].sort(
        (a, b) => Number(b.is_support) - Number(a.is_support) || a.name.localeCompare(b.name, "he"),
      ),
    [contacts],
  );

  // Searching looks at everyone; without a search only existing conversations are listed
  const noConversations = !loading && conversations.length === 0;
  const visibleConversations = choosing ? [] : conversations.filter((c) => matches(c.partner));
  const visibleContacts =
    choosing || query || noConversations
      ? sortedContacts.filter(
          (person) => matches(person) && (choosing || !conversations.some((c) => isPerson(person, c.other_id))),
        )
      : [];

  const select = (id: string) => {
    setChoosing(false);
    setSearch("");
    onSelect(id);
  };

  const isSelected = (person: ChatPerson) => Boolean(selectedId && isPerson(person, selectedId));

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-3 pt-3 pb-2 shrink-0 space-y-2.5">
        <div className="flex items-center justify-between h-8 pr-1">
          {choosing ? (
            <div className="flex items-center gap-1 -mr-2">
              <button
                type="button"
                onClick={() => {
                  setChoosing(false);
                  setSearch("");
                }}
                aria-label="חזרה לשיחות"
                className={cn(dashboardStyles.iconButton, dashboardStyles.focusRing, "sm:h-8 sm:w-8")}
              >
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <h2 className="text-sm font-semibold text-foreground">הודעה חדשה</h2>
            </div>
          ) : (
            <>
              <h2 className="text-sm font-semibold text-foreground">שיחות</h2>
              <div className="flex items-center gap-0.5 -ml-1">
                <button
                  type="button"
                  onClick={onGroupMessage}
                  title="הודעה קבוצתית"
                  aria-label="הודעה קבוצתית"
                  className={cn(dashboardStyles.iconButton, dashboardStyles.focusRing, "sm:h-8 sm:w-8")}
                >
                  <Users className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setChoosing(true)}
                  title="הודעה חדשה"
                  aria-label="הודעה חדשה"
                  className={cn(dashboardStyles.iconButton, dashboardStyles.focusRing, "sm:h-8 sm:w-8 text-primary hover:text-primary hover:bg-primary/10")}
                >
                  <SquarePen className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </div>

        <div className="relative">
          <Search
            aria-hidden="true"
            className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none"
          />
          <input
            type="text"
            inputMode="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="חיפוש אדם"
            aria-label="חיפוש אדם"
            className={cn(
              "w-full h-10 sm:h-9 pr-9 pl-8 rounded-lg bg-muted text-base sm:text-[13px] text-foreground placeholder:text-muted-foreground",
              dashboardStyles.focusRing,
            )}
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="ניקוי החיפוש"
              className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
        {offline && (
          <p role="status" className="text-xs text-amber-700 dark:text-amber-400 px-1">
            אין חיבור לשרת. מנסה להתחבר שוב...
          </p>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 pb-2 custom-scrollbar">
        {loading ? (
          <ul aria-label="טוען שיחות" className="animate-pulse">
            {[0, 1, 2, 3, 4].map((i) => (
              <li key={i} className="flex items-center gap-3 px-3 py-2.5">
                <span className="w-10 h-10 rounded-full bg-muted shrink-0" />
                <span className="flex-1 space-y-2">
                  <span className="block h-3 w-2/5 rounded bg-muted" />
                  <span className="block h-2.5 w-4/5 rounded bg-muted/70" />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <ul className="space-y-0.5">
              {visibleConversations.map((c) => (
                <Row
                  key={c.other_id}
                  person={c.partner}
                  selected={isSelected(c.partner)}
                  onClick={() => select(c.other_id)}
                  time={formatListTime(c.created_at)}
                  unread={c.unread_count}
                  preview={
                    <>
                      {c.is_own && "אני: "}
                      {c.title && c.title !== GROUP_TITLE ? c.title : c.description}
                    </>
                  }
                />
              ))}
            </ul>

            {visibleContacts.length > 0 && (
              <>
                {!choosing && <SectionLabel>{query ? "אנשי קשר נוספים" : "עם מי תרצה לדבר?"}</SectionLabel>}
                <ul className="space-y-0.5">
                  {visibleContacts.map((person) => (
                    <Row
                      key={person.id}
                      person={person}
                      selected={isSelected(person)}
                      onClick={() => select(person.id)}
                      preview={person.subtitle}
                    />
                  ))}
                </ul>
              </>
            )}

            {visibleConversations.length === 0 && visibleContacts.length === 0 && (
              <p className="px-3 py-8 text-center text-[13px] text-muted-foreground">
                {query ? "לא נמצא אדם בשם הזה" : "אין עדיין אנשי קשר במערכת"}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
