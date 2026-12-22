/**
 * Shared shell for every dashboard widget, so all cards speak one visual language:
 * flat surface, no divider under the title, quiet controls, and data drawn in the
 * user's accent color (`--primary`). See docs/design-system/dashboard.md.
 */
import { forwardRef, type ComponentProps, type ElementType, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const dashboardStyles = {
  /** Icon-only action inside a card header */
  iconButton:
    "h-9 w-9 sm:h-7 sm:w-7 p-0 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer shrink-0",
  /** Text action inside a card header (back, today…) */
  textButton:
    "h-9 sm:h-7 px-2 rounded-lg flex items-center gap-1 text-xs font-medium text-primary hover:bg-primary/10 transition-colors cursor-pointer shrink-0",
  /** Headline number of a card (donut center, average in the header) */
  figure: "text-xl font-semibold text-foreground leading-none tabular-nums",
  focusRing: "outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
} as const;

export const DashboardCard = forwardRef<HTMLDivElement, ComponentProps<"div"> & { bare?: boolean }>(
  function DashboardCard({ className, bare, ...props }, ref) {
    return (
      <div
        ref={ref}
        dir="rtl"
        className={cn(
          "@container relative flex flex-col h-full min-w-0 text-card-foreground",
          bare ? "bg-transparent" : "bg-card rounded-xl border border-border/70 overflow-hidden",
          className,
        )}
        {...props}
      />
    );
  },
);

interface DashboardCardHeaderProps {
  title: string;
  subtitle?: ReactNode;
  /** Active filters, appended to the subtitle so exported images keep their context */
  tags?: string[];
  /** Small element right next to the title (e.g. an info tooltip) */
  titleAddon?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** Extra classes for the actions area (e.g. full width when the header stacks on phones) */
  actionsClassName?: string;
}

export function DashboardCardHeader({ title, subtitle, tags = [], titleAddon, children, className, actionsClassName }: DashboardCardHeaderProps) {
  return (
    <div className={cn("flex items-start justify-between gap-3 px-4 pt-4 sm:px-5 sm:pt-[18px] shrink-0", className)}>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <h3 className="text-sm font-semibold text-foreground leading-5 truncate">{title}</h3>
          {titleAddon}
        </div>
        {(subtitle || tags.length > 0) && (
          <p className="text-xs text-muted-foreground leading-[18px] truncate">
            {subtitle}
            {tags.length > 0 && (
              <span className="text-primary font-medium">
                {subtitle ? " · " : ""}
                {tags.join(", ")}
              </span>
            )}
          </p>
        )}
      </div>
      {children && <div className={cn("flex items-center gap-1 shrink-0", actionsClassName)}>{children}</div>}
    </div>
  );
}

interface SegmentedControlProps<T extends string | number> {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; icon?: ElementType }[];
  label: string;
  className?: string;
}

export function SegmentedControl<T extends string | number>({ value, onChange, options, label, className }: SegmentedControlProps<T>) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex items-center gap-1.5 shrink-0", className)}>
      {options.map(({ value: optionValue, label: optionLabel, icon: Icon }) => {
        const active = optionValue === value;
        return (
          <button
            key={optionValue}
            type="button"
            aria-pressed={active}
            title={Icon ? optionLabel : undefined}
            onClick={() => onChange(optionValue)}
            className={cn(
              "h-8 sm:h-7 rounded-lg border text-xs font-semibold transition-colors cursor-pointer select-none",
              dashboardStyles.focusRing,
              Icon ? "w-9 sm:w-7 flex items-center justify-center" : "px-3 sm:px-2.5",
              active ? "border-primary/40 bg-primary/5 text-primary" : "border-border/60 bg-card/70 dark:bg-card/50 text-foreground hover:bg-accent/60",
            )}
          >
            {Icon ? (
              <>
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="sr-only">{optionLabel}</span>
              </>
            ) : (
              optionLabel
            )}
          </button>
        );
      })}
    </div>
  );
}

export function DashboardEmpty({ icon: Icon, title, description }: { icon?: ElementType; title: string; description?: string }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-6">
      {Icon && <Icon className="w-5 h-5 text-muted-foreground/60 mb-2" strokeWidth={1.5} aria-hidden="true" />}
      <p className="text-[13px] font-medium text-foreground">{title}</p>
      {description && <p className="text-xs text-muted-foreground mt-0.5">{description}</p>}
    </div>
  );
}

export function DashboardLoading({ label }: { label: string }) {
  return (
    <div role="status" className="flex-1 flex flex-col items-center justify-center gap-3 py-10">
      <div className="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin" aria-hidden="true" />
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

interface BarRowProps {
  label: ReactNode;
  /** Quiet context before the value, e.g. "38 מתוך 42" */
  detail?: ReactNode;
  value: ReactNode;
  /** 0–100 */
  percent: number;
  selected?: boolean;
  dimmed?: boolean;
  onClick?: () => void;
}

/** One labelled horizontal bar in the accent color. Used by every "compare a few things" widget. */
export function BarRow({ label, detail, value, percent, selected, dimmed, onClick }: BarRowProps) {
  const content = (
    <>
      <span className="flex items-baseline justify-between gap-3 text-[13px] leading-5">
        <span className={cn("flex items-center gap-2 min-w-0 text-foreground", selected && "font-semibold")}>{label}</span>
        <span className="flex items-baseline gap-2 shrink-0 tabular-nums">
          {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
          <span className="font-semibold text-foreground min-w-9 text-left">{value}</span>
        </span>
      </span>
      <span className="block mt-1 sm:mt-2 h-1 sm:h-1.5 rounded-full bg-muted overflow-hidden" aria-hidden="true">
        <span
          className="block h-full rounded-full bg-primary transition-[width] duration-500"
          style={{ width: `${percent > 0 ? Math.max(percent, 2) : 0}%` }}
        />
      </span>
    </>
  );
  const base = "block w-full text-right rounded-lg px-2 py-2 sm:py-2.5 transition-[background-color,opacity] duration-150";

  if (!onClick) return <div className={base}>{content}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={!!selected}
      className={cn(
        base,
        "cursor-pointer",
        dashboardStyles.focusRing,
        selected ? "bg-primary/[0.08] hover:bg-primary/[0.12]" : "hover:bg-muted/60",
        dimmed && "opacity-45 hover:opacity-100",
      )}
    >
      {content}
    </button>
  );
}
