/**
 * Shared page layout primitives.
 *
 * Every page inside MainLayout follows the same skeleton so that switching pages never
 * moves the content around:
 *
 *   <PageToolbar>                       ← always the first row, directly under the top bar
 *     <PageToolbarStart>  search + filter (right side in RTL)
 *     <PageToolbarEnd>    actions         (left side in RTL)
 *   </PageToolbar>
 *   …page content…
 *
 * Page titles live in the top bar (MainLayout), so pages must NOT add their own top
 * padding or horizontal padding — MainLayout's <main> already provides it.
 */
import React from "react";
import { Filter, RotateCcw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** Class tokens for page-level building blocks that can't use the components below. */
export const pageStyles = {
  /** Root wrapper of every page */
  root: "flex flex-col gap-4 pb-6",
  toolbar: "flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full min-h-9 shrink-0",
  toolbarStart: "flex items-center gap-2 flex-1 min-w-0 w-full sm:max-w-md md:max-w-lg",
  toolbarEnd: "flex items-center gap-2 shrink-0 flex-wrap",
  /** Secondary toolbar button (outline) */
  button:
    "h-9 rounded-xl gap-1.5 px-3 font-bold text-xs shadow-xs shrink-0 whitespace-nowrap cursor-pointer transition-colors text-foreground bg-card/70 dark:bg-card/50 hover:bg-accent/60 border-border/60",
  /** Primary toolbar button (filled with the user's accent color) */
  primaryButton:
    "h-9 rounded-xl gap-1.5 px-3.5 font-bold text-xs shadow-xs shrink-0 whitespace-nowrap cursor-pointer transition-colors bg-primary hover:bg-primary/90 text-primary-foreground",
  buttonIcon: "w-3.5 h-3.5 shrink-0",
  /** Segmented tab list (used by every page that has tabs) */
  tabs: "flex items-center gap-1 p-1 rounded-xl bg-muted/60 border border-border/50 w-fit max-w-full mx-auto overflow-x-auto no-scrollbar shrink-0",
  tab: "relative flex items-center gap-2 h-8 px-3.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 select-none cursor-pointer transition-colors",
  tabActive: "bg-card text-foreground shadow-xs",
  tabInactive: "text-muted-foreground hover:text-foreground hover:bg-background/60",
} as const;

export function PageToolbar({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(pageStyles.toolbar, className)} {...props} />;
}

export function PageToolbarStart({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(pageStyles.toolbarStart, className)} {...props} />;
}

export function PageToolbarEnd({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn(pageStyles.toolbarEnd, className)} {...props} />;
}

interface ToolbarSearchProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  id?: string;
}

export function ToolbarSearch({ value, onChange, placeholder = "חיפוש...", className, id }: ToolbarSearchProps) {
  return (
    <div className={cn("relative flex-1 min-w-0", className)} id={id}>
      <Search
        aria-hidden="true"
        className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground/60 pointer-events-none"
      />
      <Input
        placeholder={placeholder}
        aria-label={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="pr-9 pl-8 h-9 text-right bg-card/60 dark:bg-card/40 border-border/60 focus:bg-background focus:border-primary rounded-xl text-xs sm:text-sm w-full transition-colors"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="נקה חיפוש"
          className="absolute left-2.5 top-1/2 -translate-y-1/2 p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

interface ToolbarFilterButtonProps {
  onClick: () => void;
  active?: boolean;
  /** Number of active filters, shown as a badge */
  count?: number;
  label?: string;
  onReset?: () => void;
  id?: string;
}

export function ToolbarFilterButton({ onClick, active, count, label = "סינון", onReset, id }: ToolbarFilterButtonProps) {
  const isActive = active ?? Boolean(count && count > 0);
  return (
    <>
      <Button
        id={id}
        type="button"
        variant="outline"
        onClick={onClick}
        className={cn(pageStyles.button, isActive && "text-primary border-primary/40 bg-primary/5")}
      >
        <Filter className={cn(pageStyles.buttonIcon, "text-primary")} aria-hidden="true" />
        <span className="hidden sm:inline">{label}</span>
        {count && count > 0 ? (
          <span className="h-4 min-w-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold flex items-center justify-center">
            {count}
          </span>
        ) : isActive ? (
          <span className="w-1.5 h-1.5 rounded-full bg-primary" aria-hidden="true" />
        ) : null}
      </Button>
      {isActive && onReset && (
        <Button
          type="button"
          variant="ghost"
          onClick={onReset}
          title="נקה סינון"
          aria-label="נקה סינון"
          className="h-9 w-9 p-0 rounded-xl text-muted-foreground hover:text-destructive shrink-0 cursor-pointer"
        >
          <RotateCcw className={pageStyles.buttonIcon} aria-hidden="true" />
        </Button>
      )}
    </>
  );
}

export function PageTabs({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div role="tablist" className={cn(pageStyles.tabs, className)} {...props} />;
}

interface PageTabProps {
  id?: string;
  label: string;
  active: boolean;
  onClick: () => void;
  icon?: React.ElementType;
  badge?: number;
  className?: string;
}

export function PageTab({ id, label, active, onClick, icon: Icon, badge, className }: PageTabProps) {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(pageStyles.tab, active ? pageStyles.tabActive : pageStyles.tabInactive, className)}
    >
      {Icon && (
        <Icon
          aria-hidden="true"
          className={cn("w-4 h-4 shrink-0", active ? "text-primary" : "text-muted-foreground")}
        />
      )}
      <span>{label}</span>
      {badge !== undefined && badge > 0 && (
        <span
          className={cn(
            "text-[10px] font-black h-4 min-w-4 px-1.5 rounded-full flex items-center justify-center leading-none",
            active ? "bg-primary/10 text-primary" : "bg-destructive text-destructive-foreground",
          )}
        >
          {badge}
        </span>
      )}
    </button>
  );
}
