import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { ArrowDown, ArrowRight, Check, CheckCheck, Clock, Loader2, RotateCcw, Send } from "lucide-react";
import { dashboardStyles } from "@/components/dashboard/DashboardCard";
import { cn, extractErrorMessage } from "@/lib/utils";
import { chatApi, MAX_MESSAGE_LENGTH, MESSAGES_PAGE, type ChatMessage, type ChatPerson, type Presence } from "./chatApi";
import { formatPresence, formatTime, toThreadItems } from "./chatFormat";
import { ChatAvatar } from "./ConversationList";
import { usePolling } from "./usePolling";

const MESSAGES_INTERVAL = 4_000;
const PRESENCE_INTERVAL = 5_000;
const TYPING_IDLE_MS = 5_000;

const isTouch = () => window.matchMedia("(pointer: coarse)").matches;

function Bubble({ message, joined, onRetry }: { message: ChatMessage; joined: boolean; onRetry: () => void }) {
  const { is_own: own, status } = message;
  return (
    <div className={cn("flex flex-col", own ? "items-end" : "items-start", joined ? "mt-0.5" : "mt-3")}>
      <div
        className={cn(
          "max-w-[82%] sm:max-w-[min(75%,34rem)] px-3 py-1.5 rounded-2xl flex flex-wrap items-end gap-x-2.5",
          own ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
          own ? !joined && "rounded-tl-md" : !joined && "rounded-tr-md",
          status === "sending" && "opacity-70",
        )}
      >
        {message.title && <p className="w-full text-[13px] font-semibold leading-5 break-words">{message.title}</p>}
        <p dir="auto" className="text-[15px] sm:text-[13px] leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] text-start">
          {message.description}
        </p>
        <p
          className={cn(
            "flex items-center gap-1 mr-auto text-[11px] leading-4 tabular-nums shrink-0",
            own ? "text-primary-foreground/80" : "text-muted-foreground",
          )}
        >
          {formatTime(message.created_at)}
          {own && !status && (message.read_at ? (
            <CheckCheck className="w-3.5 h-3.5" aria-label="נקראה" />
          ) : (
            <Check className="w-3.5 h-3.5" aria-label="נשלחה" />
          ))}
          {status === "sending" && <Clock className="w-3 h-3" aria-label="נשלחת" />}
        </p>
      </div>
      {status === "failed" && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-1 flex items-center gap-1 text-xs text-destructive hover:underline cursor-pointer"
        >
          <RotateCcw className="w-3 h-3" aria-hidden="true" />
          ההודעה לא נשלחה. נסה שוב
        </button>
      )}
    </div>
  );
}

interface MessageThreadProps {
  person: ChatPerson;
  /** Shows the back button (phones, where the thread covers the list) */
  onBack?: () => void;
  /** Something was read or sent, so lists and badges elsewhere are out of date */
  onActivity: () => void;
}

export function MessageThread({ person, onBack, onActivity }: MessageThreadProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [presence, setPresence] = useState<Presence>(person);
  const [text, setText] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [showJump, setShowJump] = useState(false);

  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const atBottom = useRef(true);
  const keepOffset = useRef<number | null>(null);
  const started = useRef(false);
  const lastSeenId = useRef(0);
  const typedAt = useRef(0);
  const temporaryId = useRef(-1);

  const load = useCallback(async () => {
    try {
      const page = await chatApi.messages(person.id);
      setFailed(false);
      setLoaded(true);
      const more = page.length === MESSAGES_PAGE;
      if (!started.current || !more) setHasOlder(more);
      started.current = true;
      setMessages((previous) => {
        // A short page is the whole conversation, so anything older was deleted
        const older = more ? previous.filter((m) => m.id > 0 && m.id < page[0].id) : [];
        const unsent = previous.filter((m) => m.id < 0);
        return [...older, ...page, ...unsent];
      });
      const newest = page[page.length - 1];
      if (newest && newest.id > lastSeenId.current) {
        if (!newest.is_own) onActivity();
        lastSeenId.current = newest.id;
      }
    } catch {
      setFailed(true);
    }
  }, [person.id, onActivity]);

  usePolling(load, MESSAGES_INTERVAL, person.id);
  const isTyping = () => Date.now() - typedAt.current < TYPING_IDLE_MS;
  const reportPresence = async () => {
    try {
      setPresence(await chatApi.presence(person.id, isTyping()));
    } catch {
      // Presence is a nicety; the message polling already reports connection problems
    }
  };
  usePolling(reportPresence, PRESENCE_INTERVAL, person.id, person.is_active);

  // Stay at the newest message, unless the user scrolled up or is loading older ones
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (keepOffset.current !== null) {
      el.scrollTop = el.scrollHeight - keepOffset.current;
      keepOffset.current = null;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    } else if (messages[messages.length - 1] && !messages[messages.length - 1].is_own) {
      setShowJump(true);
    }
  }, [messages]);

  // The phone keyboard changes the height of the thread
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isTouch()) input.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [text]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (atBottom.current) setShowJump(false);
  };

  const jumpToEnd = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });

  const loadOlder = async () => {
    const first = messages.find((m) => m.id > 0);
    if (!first || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await chatApi.messages(person.id, first.id);
      setHasOlder(page.length === MESSAGES_PAGE);
      const el = scroller.current;
      if (el) keepOffset.current = el.scrollHeight - el.scrollTop;
      setMessages((previous) => [...page, ...previous]);
    } catch {
      setSendError("טעינת ההודעות הקודמות נכשלה. נסה שוב.");
    } finally {
      setLoadingOlder(false);
    }
  };

  const deliver = async (message: ChatMessage) => {
    try {
      const saved = await chatApi.send(person.id, message.description);
      setSendError(null);
      setMessages((previous) => {
        // The polling may have brought the saved message already
        const rest = previous.filter((m) => m.id !== message.id && m.id !== saved.id);
        return [...rest.filter((m) => m.id > 0), saved, ...rest.filter((m) => m.id < 0)];
      });
      onActivity();
    } catch (error) {
      setSendError(isAxiosError(error) && error.response ? extractErrorMessage(error, "שליחת ההודעה נכשלה") : null);
      setMessages((previous) => previous.map((m) => (m.id === message.id ? { ...m, status: "failed" } : m)));
    }
  };

  const send = () => {
    const description = text.trim();
    if (!description) return;
    const message: ChatMessage = {
      id: temporaryId.current--,
      title: null,
      description,
      created_at: new Date().toISOString(),
      read_at: null,
      is_own: true,
      status: "sending",
    };
    typedAt.current = 0;
    atBottom.current = true;
    setText("");
    setMessages((previous) => [...previous, message]);
    input.current?.focus();
    void deliver(message);
  };

  const retry = (message: ChatMessage) => {
    setMessages((previous) => previous.map((m) => (m.id === message.id ? { ...m, status: "sending" } : m)));
    void deliver(message);
  };

  const items = useMemo(() => toThreadItems(messages), [messages]);
  const state = person.is_active ? formatPresence(presence) : "";
  const header = { ...person, ...presence, is_online: person.is_active && presence.is_online };
  const available = presence.is_typing || (presence.is_online && presence.chat_status === "online");

  return (
    <div dir="rtl" className="flex flex-col h-full min-h-0 w-full">
      <header className="flex items-center gap-3 h-14 px-3 sm:px-4 border-b border-border/70 shrink-0">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="חזרה לשיחות"
            className={cn("h-10 w-10 -mr-2 rounded-lg flex items-center justify-center text-foreground cursor-pointer", dashboardStyles.focusRing)}
          >
            <ArrowRight className="w-5 h-5" aria-hidden="true" />
          </button>
        )}
        <ChatAvatar person={header} size="sm" />
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground leading-5 truncate">{person.name}</h2>
          <p className="text-xs leading-[18px] text-muted-foreground truncate">
            {state && <span className={cn(available && "text-emerald-700 dark:text-emerald-400")}>{state}</span>}
            {state && person.subtitle && " · "}
            {person.subtitle}
          </p>
        </div>
      </header>

      <div className="relative flex-1 min-h-0">
        <div
          ref={scroller}
          onScroll={onScroll}
          role="log"
          aria-label={`השיחה עם ${person.name}`}
          tabIndex={0}
          className="h-full overflow-y-auto overscroll-contain px-3 sm:px-5 pb-3 custom-scrollbar outline-none flex flex-col"
        >
          {!loaded ? (
            <div className="flex-1 flex items-center justify-center text-[13px] text-muted-foreground">
              {failed ? (
                "טעינת השיחה נכשלה. מנסה שוב..."
              ) : (
                <Loader2 className="w-5 h-5 animate-spin text-primary" aria-label="טוען את השיחה" />
              )}
            </div>
          ) : messages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-1 px-6">
              <p className="text-[13px] font-medium text-foreground">אין עדיין הודעות עם {person.name}</p>
              <p className="text-xs text-muted-foreground">ההודעה הראשונה שתכתוב תפתח את השיחה</p>
            </div>
          ) : (
            <div className="mt-auto w-full max-w-4xl mx-auto">
              {hasOlder && (
                <div className="flex justify-center pt-3">
                  <button type="button" onClick={loadOlder} disabled={loadingOlder} className={cn(dashboardStyles.textButton, dashboardStyles.focusRing)}>
                    {loadingOlder && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                    הודעות קודמות
                  </button>
                </div>
              )}
              {items.map(({ message, day, joined }) => (
                <div key={message.id}>
                  {day && (
                    <div className="flex items-center gap-3 pt-5 pb-1 text-xs text-muted-foreground">
                      <span className="flex-1 h-px bg-border/70" aria-hidden="true" />
                      {day}
                      <span className="flex-1 h-px bg-border/70" aria-hidden="true" />
                    </div>
                  )}
                  <Bubble message={message} joined={joined} onRetry={() => retry(message)} />
                </div>
              ))}
            </div>
          )}
        </div>
        {showJump && (
          <button
            type="button"
            onClick={jumpToEnd}
            className={cn(
              "absolute bottom-3 left-1/2 -translate-x-1/2 h-8 px-3 rounded-full bg-primary text-primary-foreground text-xs font-medium flex items-center gap-1.5 cursor-pointer",
              dashboardStyles.focusRing,
            )}
          >
            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
            הודעה חדשה
          </button>
        )}
      </div>

      <footer className="border-t border-border/70 px-3 sm:px-4 pt-2.5 pb-[calc(0.625rem+var(--chat-safe-bottom,0px))] shrink-0">
        {!person.is_active ? (
          <p className="py-1.5 text-center text-[13px] text-muted-foreground">
            האדם הזה כבר לא פעיל במערכת, ולכן אי אפשר לשלוח לו הודעות.
          </p>
        ) : (
          <>
            {!person.has_account && (
              <p className="pb-2 w-full max-w-4xl mx-auto text-xs text-muted-foreground">
                ל{person.name} אין עדיין חשבון במערכת. ההודעות יחכו עד הכניסה הראשונה.
              </p>
            )}
            {sendError && (
              <p role="alert" className="pb-2 w-full max-w-4xl mx-auto text-xs text-destructive">
                {sendError}
              </p>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
              className="flex items-end gap-2 w-full max-w-4xl mx-auto"
            >
              <textarea
                ref={input}
                rows={1}
                value={text}
                maxLength={MAX_MESSAGE_LENGTH}
                onChange={(e) => {
                  setText(e.target.value);
                  const started = e.target.value.trim() !== "" && !isTyping();
                  typedAt.current = e.target.value.trim() ? Date.now() : 0;
                  if (started) void reportPresence();
                }}
                onKeyDown={(e) => {
                  // On a phone the keyboard's Enter adds a line, as in other chat apps
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !isTouch()) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="כתיבת הודעה"
                aria-label={`הודעה ל${person.name}`}
                className={cn(
                  "flex-1 min-w-0 min-h-10 px-3.5 py-2 rounded-xl bg-muted text-base sm:text-[13px] leading-6 text-foreground placeholder:text-muted-foreground resize-none custom-scrollbar",
                  dashboardStyles.focusRing,
                )}
              />
              <button
                type="submit"
                disabled={!text.trim()}
                aria-label="שליחה"
                title="שליחה (Enter)"
                className={cn(
                  "h-10 w-10 rounded-xl bg-primary text-primary-foreground flex items-center justify-center shrink-0 transition-opacity cursor-pointer hover:bg-primary/90 disabled:opacity-40 disabled:cursor-default",
                  dashboardStyles.focusRing,
                )}
              >
                <Send className="w-4 h-4 -scale-x-100" aria-hidden="true" />
              </button>
            </form>
          </>
        )}
      </footer>
    </div>
  );
}
