import { useState, type ReactNode } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  ArchiveRestore,
  Bug,
  CheckCircle2,
  Clock,
  ExternalLink,
  ImageOff,
  LifeBuoy,
  Lightbulb,
  Loader2,
  MessageSquareText,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { feedbackCategoryLabels, getScreenshotUrl, normalizeCategory } from "./feedbackUtils";

export type FeedbackDecision = "approved" | "done" | "in_progress" | "rejected";
export type ArchiveDuration = "24h" | "7d" | "30d" | "permanent";

export interface FeedbackDetailData {
  id?: string | number;
  category?: string;
  title?: string;
  description?: string;
  status?: string;
  screenshot_url?: string;
  department_name?: string;
  created_at?: string;
  context_page?: string;
  resolution_comment?: string;
  admin_reply?: string;
}

export interface FeedbackDetailItem {
  data: FeedbackDetailData;
  type: "feedback" | "support";
}

interface FeedbackDetailDrawerProps {
  item: FeedbackDetailItem | null;
  authorName: string;
  statusBadge: ReactNode;
  reply: string;
  onReplyChange: (value: string) => void;
  archiveDuration: ArchiveDuration;
  onArchiveDurationChange: (value: ArchiveDuration) => void;
  submitting: boolean;
  onDecision: (decision: FeedbackDecision) => void;
  onClose: () => void;
}

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  bug: Bug,
  improvement: Lightbulb,
  feature: Sparkles,
  support: LifeBuoy,
  archive_restore: ArchiveRestore,
};

const ARCHIVE_DURATIONS: { value: ArchiveDuration; label: string }[] = [
  { value: "24h", label: "24 שעות" },
  { value: "7d", label: "7 ימים" },
  { value: "30d", label: "30 ימים" },
  { value: "permanent", label: "קבוע" },
];

const formatDateTime = (value?: string) => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("he-IL", {
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Screenshot({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  const src = getScreenshotUrl(url);

  if (failed) {
    return (
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
        <ImageOff className="size-4 shrink-0" aria-hidden="true" />
        לא ניתן להציג את צילום המסך. ייתכן שהקובץ פגום או נמחק.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        className="block overflow-hidden rounded-lg border border-border/60 bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <img
          src={src}
          alt="צילום המסך שצורף לפנייה"
          className="mx-auto max-h-64 w-full object-contain"
          onError={() => setFailed(true)}
        />
      </a>
      <a
        href={src}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
      >
        <ExternalLink className="size-3.5" aria-hidden="true" />
        פתיחה בגודל מלא
      </a>
    </div>
  );
}

export function FeedbackDetailDrawer({
  item,
  authorName,
  statusBadge,
  reply,
  onReplyChange,
  archiveDuration,
  onArchiveDurationChange,
  submitting,
  onDecision,
  onClose,
}: FeedbackDetailDrawerProps) {
  // The button clicked last shows the spinner while the parent is submitting.
  const [pending, setPending] = useState<FeedbackDecision | null>(null);

  const data: FeedbackDetailData = item?.data ?? {};
  const category = normalizeCategory(data.category) || (item?.type === "support" ? "support" : "");
  const isArchive = data.category === "archive_restore" || Boolean(data.title?.includes("שחזור"));
  const CategoryIcon = CATEGORY_ICONS[category] ?? MessageSquareText;
  const categoryLabel =
    feedbackCategoryLabels[category] || (item?.type === "support" ? "קריאת תמיכה" : "פניית משוב");
  const title = data.title?.trim() || categoryLabel;
  const createdAt = formatDateTime(data.created_at);
  const previousReply = (data.resolution_comment || data.admin_reply || "").trim();

  const details: { label: string; value: ReactNode }[] = [
    { label: "שולח", value: authorName },
    { label: "מחלקה", value: data.department_name || "ללא מחלקה" },
    { label: "סוג", value: categoryLabel },
    ...(createdAt ? [{ label: "נשלח", value: createdAt }] : []),
    ...(data.context_page ? [{ label: "נשלח מהעמוד", value: <span dir="ltr">{data.context_page}</span> }] : []),
  ];

  const decide = (decision: FeedbackDecision) => {
    setPending(decision);
    onDecision(decision);
  };

  const spinnerOr = (decision: FeedbackDecision, icon: ReactNode) =>
    pending === decision && submitting ? <Loader2 className="animate-spin" aria-hidden="true" /> : icon;

  return (
    <DialogPrimitive.Root open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[200] bg-black/40 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          dir="rtl"
          aria-describedby={undefined}
          className="fixed z-[250] flex flex-col overflow-hidden bg-background shadow-2xl outline-none duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 inset-x-0 bottom-0 max-h-[92dvh] rounded-t-[1.75rem] data-[state=open]:slide-in-from-bottom data-[state=closed]:slide-out-to-bottom sm:inset-auto sm:left-1/2 sm:top-1/2 sm:bottom-auto sm:w-[calc(100vw-2rem)] sm:max-w-2xl sm:max-h-[88vh] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[1.75rem] sm:border sm:border-border/60 sm:data-[state=open]:slide-in-from-bottom-0 sm:data-[state=open]:zoom-in-95 sm:data-[state=closed]:zoom-out-95"
        >
          {/* Header */}
          <header className="space-y-3 border-b border-border/60 px-6 py-5">
            <div className="flex items-start gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <CategoryIcon className="size-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <DialogPrimitive.Title className="truncate text-base font-semibold text-foreground">
                  {title}
                </DialogPrimitive.Title>
                <p className="truncate text-sm text-muted-foreground">
                  {authorName}
                  {createdAt && ` · ${createdAt}`}
                </p>
              </div>
              <DialogPrimitive.Close asChild>
                <Button variant="ghost" size="icon-sm" aria-label="סגירה">
                  <X className="size-4" aria-hidden="true" />
                </Button>
              </DialogPrimitive.Close>
            </div>
            <div className="flex flex-wrap items-center gap-2">{statusBadge}</div>
          </header>

          {/* Body */}
          <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6 custom-scrollbar">
            <Section title="תוכן הפנייה">
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                {data.description?.trim() || "לא נכתב תוכן לפנייה."}
              </p>
            </Section>

            {item?.type === "feedback" && data.screenshot_url && (
              <Section title="צילום מסך">
                <Screenshot key={data.screenshot_url} url={data.screenshot_url} />
              </Section>
            )}

            <Section title="פרטים">
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                {details.map((row) => (
                  <div key={row.label} className="contents">
                    <dt className="text-muted-foreground">{row.label}</dt>
                    <dd className="min-w-0 truncate text-foreground">{row.value}</dd>
                  </div>
                ))}
              </dl>
            </Section>

            {previousReply && (
              <Section title="מענה קודם">
                <p className="whitespace-pre-wrap rounded-lg bg-muted/50 px-4 py-3 text-sm leading-relaxed text-foreground">
                  {previousReply}
                </p>
              </Section>
            )}

            {isArchive && (
              <Section title="משך הגישה לארכיון אם הבקשה תאושר">
                <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="משך הגישה לארכיון">
                  {ARCHIVE_DURATIONS.map((d) => (
                    <Button
                      key={d.value}
                      type="button"
                      size="sm"
                      role="radio"
                      aria-checked={archiveDuration === d.value}
                      variant={archiveDuration === d.value ? "secondary" : "ghost"}
                      onClick={() => onArchiveDurationChange(d.value)}
                    >
                      {d.label}
                    </Button>
                  ))}
                </div>
              </Section>
            )}
          </div>

          {/* Reply and decision */}
          <footer className="space-y-3 border-t border-border/60 px-6 py-4">
            <label htmlFor="feedback-reply" className="text-xs font-medium text-muted-foreground">
              מענה לשולח
            </label>
            <Textarea
              id="feedback-reply"
              value={reply}
              onChange={(e) => onReplyChange(e.target.value)}
              placeholder="התשובה תישלח לשולח. כדי לדחות את הפנייה צריך לכתוב נימוק."
              rows={3}
              className="resize-none"
            />
            <div className="flex items-center gap-2">
              <Button
                variant="default"
                disabled={submitting}
                onClick={() => decide(isArchive ? "approved" : "done")}
              >
                {spinnerOr(isArchive ? "approved" : "done", <CheckCircle2 aria-hidden="true" />)}
                {isArchive ? "אישור שחזור" : "סימון כטופל"}
              </Button>
              <Button variant="outline" disabled={submitting} onClick={() => decide("in_progress")}>
                {spinnerOr("in_progress", <Clock aria-hidden="true" />)}
                בטיפול
              </Button>
              <Button
                variant="ghost"
                disabled={submitting}
                onClick={() => decide("rejected")}
                className={cn("ms-auto text-destructive hover:text-destructive")}
              >
                {spinnerOr("rejected", <X aria-hidden="true" />)}
                {isArchive ? "דחיית הבקשה" : "דחיית הפנייה"}
              </Button>
            </div>
          </footer>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
