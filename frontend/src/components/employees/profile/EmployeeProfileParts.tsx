import { useState } from "react";
import type { Employee } from "@/types/employee.types";
import { Loader2, Save, Settings, ShieldCheck, UserX, AlertTriangle, CheckCircle2, Pencil, X as XIcon, Clock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn, cleanUnitName } from "@/lib/utils";
import { WhatsAppIcon } from "@/components/common/WhatsAppIcon";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { motion } from "framer-motion";

// ── Shared Component: UnitPicker ──────────────────────────────────────────────
export const UnitPicker = ({
  label,
  value,
  options,
  onChange,
  disabled,
  icon: Icon,
}: any) => (
  <div className="flex-1 space-y-1.5">
    <div className="flex items-center gap-1.5 px-0.5">
      {Icon && <Icon className="w-3.5 h-3.5 text-muted-foreground" />}
      <span className="text-xs font-semibold text-muted-foreground">
        {label}
      </span>
    </div>
    <Select
      value={value?.toString() || ""}
      onValueChange={onChange}
      disabled={disabled}
    >
      <SelectTrigger className="w-full bg-background border-border/60 transition-all h-9 rounded-lg font-medium text-xs sm:text-sm px-3 shadow-xs">
        <SelectValue placeholder={`בחר ${label}`} />
      </SelectTrigger>
      <SelectContent dir="rtl">
        {options && Array.isArray(options) && options.map((opt: any) => (
          <SelectItem key={opt.id} value={opt.id.toString()}>
            {cleanUnitName(opt.name)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
);

// ── Shared Component: Field Display (with double-click inline edit) ───────────
export const Field = ({
  label,
  value,
  mono = false,
  href,
  icon: Icon,
  valueClassName,
  fieldKey,
  onSave,
  className,
}: {
  label: string;
  value?: string | null | React.ReactNode;
  mono?: boolean;
  href?: string;
  icon?: any;
  valueClassName?: string;
  fieldKey?: string;
  onSave?: (key: string, value: string) => void;
  className?: string;
}) => {
  const hasValue =
    value !== undefined && value !== null && value !== "" && value !== "-";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const handleDoubleClick = () => {
    if (!fieldKey || !onSave) return;
    setDraft(typeof value === "string" ? value : "");
    setEditing(true);
  };

  const handleSave = () => {
    if (fieldKey && onSave) onSave(fieldKey, draft);
    setEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleSave();
    }
    if (e.key === "Escape") setEditing(false);
  };

  const normalizedHref = href?.trim();
  const isEmail =
    label?.includes("אימייל") ||
    label?.includes("דואר אלקטרוני") ||
    fieldKey === "email" ||
    (normalizedHref && normalizedHref.startsWith("mailto:"));

  const isPhone =
    label?.includes("טלפון") ||
    fieldKey?.includes("phone") ||
    (normalizedHref && normalizedHref.startsWith("tel:"));

  const safeHref =
    hasValue && (normalizedHref || isEmail || isPhone)
      ? isEmail
        ? `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
            (normalizedHref || String(value)).replace(/^mailto:/i, "").trim(),
          )}`
        : isPhone || normalizedHref?.startsWith("tel:")
          ? `tel:${(normalizedHref || String(value))
              .slice(normalizedHref?.startsWith("tel:") ? 4 : 0)
              .trim()
              .replace(/\s+/g, "")}`
          : normalizedHref
      : undefined;

  const rawPhone = hasValue && isPhone ? String(value).replace(/\D/g, "") : "";
  const whatsAppPhone = rawPhone.startsWith("0")
    ? "972" + rawPhone.substring(1)
    : rawPhone.startsWith("972")
      ? rawPhone
      : rawPhone
        ? "972" + rawPhone
        : "";
  const whatsAppUrl = whatsAppPhone ? `https://wa.me/${whatsAppPhone}` : null;

  const isExternalLink =
    safeHref?.startsWith("http") ||
    safeHref?.startsWith("tel:") ||
    safeHref?.startsWith("mailto:");

  const isEditable = !!(fieldKey && onSave);

  // ── Inline edit mode ─────────────────────────────────────────────────────
  if (editing) {
    return (
      <div className={cn("space-y-1.5 p-3 rounded-lg bg-primary/5 border border-primary/20", className)}>
        <span className="text-xs sm:text-sm font-medium text-muted-foreground">{label}</span>
        <div className="flex items-center gap-2">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            dir="auto"
            className="flex-1 text-sm sm:text-base font-semibold bg-background border border-input rounded-md px-2.5 py-1.5 outline-none focus:ring-1 focus:ring-primary"
          />
          <button
            onClick={handleSave}
            className="p-1.5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer"
            title="שמור"
          >
            <Save className="w-4 h-4" />
          </button>
          <button
            onClick={() => setEditing(false)}
            className="p-1.5 rounded-md bg-muted text-muted-foreground hover:bg-muted/80 transition-colors cursor-pointer"
            title="בטל"
          >
            <XIcon className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // ── Regular view mode ─────────────────────────────────────────────────────
  return (
    <div
      onDoubleClick={handleDoubleClick}
      className={cn(
        "space-y-1.5 transition-colors group relative rounded-lg p-3 -m-3 min-w-0",
        isEditable && "hover:bg-muted/40 cursor-pointer",
        className,
      )}
      title={isEditable ? "לחץ פעמיים לעריכה מהירה" : undefined}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs sm:text-sm font-medium text-muted-foreground flex items-center gap-1.5">
          {Icon && <Icon className="w-4 h-4 text-muted-foreground/70" />}
          <span>{label}</span>
        </span>
        {isEditable && (
          <Pencil className="w-3.5 h-3.5 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
        )}
      </div>

      <div className="flex items-center gap-2.5 mt-1">
        {hasValue ? (
          safeHref ? (
            <div className="flex items-center gap-2.5">
              <a
                href={safeHref}
                target={isEmail ? "_blank" : undefined}
                rel={isEmail ? "noopener noreferrer" : undefined}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  "text-sm sm:text-base font-semibold text-primary hover:underline break-all",
                  mono && "font-mono",
                  valueClassName,
                )}
              >
                {value}
              </a>
              {isPhone && whatsAppUrl && (
                <a
                  href={whatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="p-1.5 rounded-md bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20 transition-colors shrink-0"
                  title="וואטסאפ"
                >
                  <WhatsAppIcon className="w-4 h-4" />
                </a>
              )}
            </div>
          ) : (
            <span
              className={cn(
                "text-sm sm:text-base font-semibold text-foreground",
                mono && "font-mono",
                valueClassName,
              )}
            >
              {value}
            </span>
          )
        ) : (
          <span className="text-sm sm:text-base text-muted-foreground/40 font-light select-none">—</span>
        )}
      </div>
    </div>
  );
};

// ── Shared Component: Edit Field Wrapper ─────────────────────────────────────
export const EditField = ({
  label,
  children,
  icon: Icon,
  className,
}: {
  label: string;
  children: React.ReactNode;
  icon?: any;
  className?: string;
}) => (
  <div className={cn("space-y-1.5", className)}>
    <div className="flex items-center gap-1.5 px-0.5">
      {Icon && <Icon className="w-3.5 h-3.5 text-muted-foreground" />}
      <Label className="text-xs font-semibold text-muted-foreground">
        {label}
      </Label>
    </div>
    <div className="relative">{children}</div>
  </div>
);

// ── Section Card ──────────────────────────────────────────────────────────────
export const Section = ({
  title,
  icon: Icon,
  children,
  className,
  contentClassName,
  action,
}: {
  title: string;
  icon?: any;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  action?: React.ReactNode;
}) => (
  <div
    className={cn(
      "rounded-xl border border-border/50 bg-card/50 dark:bg-card/20 backdrop-blur-xs overflow-hidden shadow-2xs",
      "max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent max-sm:shadow-none max-sm:backdrop-blur-none max-sm:overflow-visible",
      className,
    )}
  >
    <div className="flex items-center justify-between px-6 sm:px-7 py-4 sm:py-4.5 border-b border-border/40 bg-muted/20 max-sm:px-1 max-sm:pt-1 max-sm:pb-2 max-sm:bg-transparent">
      <div className="flex items-center gap-2.5">
        {Icon && <Icon className="w-4.5 h-4.5 sm:w-5 sm:h-5 text-primary" />}
        <span className="text-sm sm:text-base font-bold text-foreground">
          {title}
        </span>
      </div>
      {action}
    </div>
    <div className={cn("p-6 sm:p-8 max-sm:px-1 max-sm:pt-4 max-sm:pb-0", contentClassName)}>{children}</div>
  </div>
);

// ── Organization tree: department -> section -> team ────────────────────────
export const OrgTree = ({
  levels,
}: {
  levels: { label: string; value?: string | null }[];
}) => {
  const nodes = levels.filter((l) => l.value && l.value.trim() && l.value !== "-");
  if (!nodes.length) {
    return <p className="text-sm text-muted-foreground">לא שובץ ליחידה</p>;
  }
  return (
    <ol className="relative" aria-label="שיוך ארגוני">
      {nodes.map((node, i) => {
        const isLast = i === nodes.length - 1;
        return (
          <li
            key={node.label}
            className="relative flex items-start gap-3"
            style={{ paddingInlineStart: `${i * 1.25}rem` }}
          >
            {i > 0 && (
              <span
                aria-hidden="true"
                className="absolute -top-[1.9rem] h-[2.65rem] w-4 border-b-2 border-s-2 border-primary/25 rounded-es-lg"
                style={{ insetInlineStart: `calc(${(i - 1) * 1.25 + 0.375}rem - 1px)` }}
              />
            )}
            <span
              aria-hidden="true"
              className={cn(
                "relative z-10 mt-1.5 w-3 h-3 rounded-full shrink-0 ring-4 ring-background",
                isLast ? "bg-primary" : "bg-primary/35",
              )}
            />
            <div className={cn("min-w-0", !isLast && "pb-3")}>
              <div className="text-[11px] font-medium text-muted-foreground leading-tight">
                {node.label}
              </div>
              <div
                className={cn(
                  "font-bold leading-snug truncate",
                  isLast ? "text-base text-foreground" : "text-sm text-foreground/80",
                )}
              >
                {node.value}
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
};

// ── Active Status Popover ───────────────────────────────────────────────────
export const ActiveStatusPopover = ({ isActive, onChange, disabled }: any) => {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          disabled={disabled}
          className={cn(
            "w-8 h-8 rounded-full flex items-center justify-center transition-all",
            isActive
              ? "bg-emerald-500 text-white hover:bg-emerald-600"
              : "bg-rose-500 text-white hover:bg-rose-600",
            disabled && "opacity-50 cursor-not-allowed",
          )}
          title={isActive ? "שוטר פעיל" : "שוטר לא פעיל"}
        >
          <div
            className={cn(
              "w-2.5 h-2.5 rounded-full bg-white",
              isActive ? "animate-pulse" : "",
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="w-56 p-4 rounded-2xl border-border/40"
        dir="rtl"
      >
        <div className="space-y-3">
          <p className="text-[11px] text-muted-foreground font-bold leading-relaxed">
            {isActive
              ? "השוטר מוגדר כפעיל במערכת. ניתן להעביר אותו למצב לא פעיל במידה וסיים את תפקידו או עבר יחידה."
              : "השוטר מוגדר כלא פעיל. הוא לא יופיע בדוחות השוטפים ובמצבת כוח האדם הפעילה."}
          </p>
          <Button
            variant={isActive ? "destructive" : "default"}
            size="sm"
            className="w-full h-9"
            onClick={() => {
              onChange(!isActive);
              setOpen(false);
            }}
          >
            {isActive ? "העבר ללא פעיל" : "החזר לפעיל"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};

// ── Deactivate Confirmation Modal ──────────────────────────────────────────
export const DeactivateConfirmModal = ({
  open,
  onOpenChange,
  employee,
  onConfirm,
  loading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  employee: Employee | null;
  onConfirm: () => void;
  loading: boolean;
}) => {
  if (!employee) return null;

  const fullName =
    `${employee.first_name || ""} ${employee.last_name || ""}`.trim() ||
    "העובד";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-lg p-6 sm:p-7 rounded-[2rem] border border-rose-200/60 dark:border-rose-900/40 shadow-2xl bg-white dark:bg-slate-950"
        dir="rtl"
      >
        <DialogHeader className="text-right space-y-3">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 border border-rose-500/20 shadow-sm">
              <UserX className="w-6 h-6" />
            </div>
            <div className="space-y-0.5">
              <DialogTitle className="text-xl font-black text-slate-900 dark:text-white tracking-tight">
                העברת {fullName} למצב לא פעיל
              </DialogTitle>
              <DialogDescription className="text-xs font-bold text-slate-500 dark:text-slate-400">
                אישור השהיית שוטר והעברתו לארכיון המערכת
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-4 py-3">
          {/* Subtle Notice Banner */}
          <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-400 text-xs font-bold">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
            <span>השהיית שוטר אינה מוחקת את נתוניו מהמערכת</span>
          </div>

          {/* Structured Cards List */}
          <div className="space-y-2.5">
            {/* Card 1: Data Preserved */}
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80 flex items-start gap-3.5 transition-colors">
              <div className="w-8 h-8 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 mt-0.5 border border-emerald-500/20">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 text-right flex-1">
                <h5 className="text-xs font-black text-slate-900 dark:text-slate-100">
                  הנתונים נשמרים במאגר מאובטח
                </h5>
                <p className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                  הפרטים האישיים, היסטוריית הנוכחות והתיעוד יישמרו במאגר באופן
                  מאובטח.
                </p>
              </div>
            </div>

            {/* Card 2: Hidden from Commanders */}
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80 flex items-start gap-3.5 transition-colors">
              <div className="w-8 h-8 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0 mt-0.5 border border-rose-500/20">
                <UserX className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 text-right flex-1">
                <h5 className="text-xs font-black text-slate-900 dark:text-slate-100">
                  הסתרה מכלל המפקדים והרשימות
                </h5>
                <p className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                  השוטר לא יוצג למפקדים השונים, בסידורי העבודה, ברשימות השוטפות
                  ובדוחות הפעילים.
                </p>
              </div>
            </div>

            {/* Card 3: Admin Only Access & Restore */}
            <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80 flex items-start gap-3.5 transition-colors">
              <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0 mt-0.5 border border-purple-500/20">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 text-right flex-1">
                <h5 className="text-xs font-black text-slate-900 dark:text-slate-100">
                  מאגר ייעודי ושחזור לאדמין בלבד
                </h5>
                <p className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400 leading-relaxed">
                  השוטר יופיע במאגר הלא-פעילים הנגיש למנהלי מערכת בלבד, ורק מנהל
                  מערכת (אדמין) מוסמך לצפות בו ולהחזירו לפעילות מלאה.
                </p>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter className="flex flex-col-reverse sm:flex-row gap-3 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
            className="h-10 border-slate-200 dark:border-slate-800 flex-1 hover:bg-slate-100 dark:hover:bg-slate-900"
          >
            ביטול
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={onConfirm}
            disabled={loading}
            className="h-10 bg-destructive hover:bg-destructive/90 text-white flex-1"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin ml-2" />
            ) : (
              <UserX className="w-4 h-4 ml-2" />
            )}
            אישור והעברה ללא פעיל
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ── Tab Button (New Premium Design) ──────────────────────────────────────────
export const TabButton = ({ active, onClick, icon: Icon, label }: any) => (
  <button
    type="button"
    onClick={onClick}
    className={cn(
      "flex-1 flex items-center justify-center transition-all relative group h-full rounded-xl",
      active
        ? "text-primary font-semibold"
        : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 font-semibold",
    )}
  >
    {active && (
      <motion.div
        layoutId="activeTab"
        className="absolute inset-1 bg-white dark:bg-slate-800 rounded-xl shadow-[0_2px_8px_rgba(0,0,0,0.08)]"
        initial={false}
        transition={{ type: "spring", bounce: 0.15, duration: 0.4 }}
      />
    )}
    <div className="relative z-10 flex items-center gap-2">
      {Icon && (
        <Icon
          className={cn(
            "w-4 h-4 transition-all duration-200",
            active
              ? "text-primary scale-110"
              : "text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300",
          )}
        />
      )}
      <span className="text-xs sm:text-sm tracking-tight leading-none whitespace-nowrap transition-all">
        {label}
      </span>
    </div>
  </button>
);

// ── Mobile Profile Header (Compact & Streamlined) ───────────────────────────
export const MobileProfileHeader = ({
  employee,
  displayName,
  commanderTitle,
  serviceTypeName,
}: any) => {
  const displayService =
    serviceTypeName || employee?.service_type_name || employee?.service_type;

  return (
    <div className="flex items-center gap-3.5 p-3.5 sm:p-4 bg-card/50 backdrop-blur-xl rounded-2xl border border-border/40 mb-3 lg:hidden relative overflow-hidden shadow-2xs">
      <div
        className={cn(
          "w-13 h-13 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center text-lg sm:text-xl font-black shrink-0 border-2 border-white dark:border-slate-900 shadow-xs",
          employee.is_active
            ? "bg-primary text-primary-foreground"
            : "bg-slate-200 text-slate-500",
        )}
      >
        {employee.first_name?.[0]}
        {employee.last_name?.[0]}
      </div>

      <div className="flex-1 min-w-0 text-right">
        <div className="flex items-center gap-2 flex-wrap">
          <h2 className="text-base sm:text-lg font-black tracking-tight text-foreground truncate">
            {displayName}
          </h2>
          <Badge
            variant={employee.is_active ? "outline" : "destructive"}
            className="rounded-full px-2 py-0.5 font-bold text-[10px] h-5"
          >
            {employee.is_active ? "פעיל" : "לא פעיל"}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap text-xs">
          {commanderTitle && (
            <span className="font-bold text-primary">{commanderTitle}</span>
          )}
          {employee.position && (
            <span className="text-muted-foreground font-medium truncate">
              {commanderTitle ? "• " : ""}
              {employee.position}
            </span>
          )}
          {displayService && (
            <Badge
              variant="secondary"
              className="rounded-md px-1.5 py-0 text-[10px] font-bold h-4 bg-muted text-muted-foreground border-0"
            >
              {displayService}
            </Badge>
          )}
        </div>
      </div>
    </div>
  );
};

// ── Action Footer (Sticky for Mobile) ────────────────────────────────────────
export const ActionFooter = ({
  editMode,
  onEdit,
  onSave,
  onCancel,
  saving,
  isActive,
  onToggleActive,
  onDelete,
  deletionPending,
}: any) => (
  <div className="lg:hidden fixed bottom-0 left-0 right-0 p-4 bg-background border-t border-border z-50 flex gap-3">
    {editMode ? (
      <>
        <Button
          onClick={onSave}
          disabled={saving}
          className="flex-1 h-10"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin ml-2" />
          ) : (
            <Save className="w-4 h-4 ml-2" />
          )}{" "}
          שמור
        </Button>
        <Button
          variant="outline"
          onClick={onCancel}
          className="flex-1 h-10 bg-white dark:bg-slate-900"
        >
          ביטול
        </Button>
      </>
    ) : (
      <div className="flex gap-2 w-full">
        <Button onClick={onEdit} className="flex-1 h-10">
          <Settings className="w-4 h-4 ml-2" /> עריכת פרופיל
        </Button>
        <Button
          variant="outline"
          onClick={onToggleActive}
          className={cn(
            "flex-1 h-10 border",
            isActive
              ? "bg-rose-50 border-rose-200 text-rose-600 dark:bg-rose-950/20 dark:border-rose-900/50 dark:text-rose-400"
              : "bg-emerald-50 border-emerald-200 text-emerald-600 dark:bg-emerald-950/20 dark:border-emerald-900/50 dark:text-emerald-400",
          )}
        >
          {isActive ? "העבר ללא פעיל" : "החזר לפעיל"}
        </Button>
        {onDelete && (
          <Button
            variant="outline"
            size="icon"
            onClick={onDelete}
            aria-label={deletionPending ? "בקשת מחיקה ממתינה לאישור" : "מחיקת שוטר"}
            title={deletionPending ? "בקשת מחיקה ממתינה לאישור" : "מחיקת שוטר"}
            className={cn(
              "h-10 w-10 shrink-0 border",
              deletionPending
                ? "border-amber-200 text-amber-700 dark:border-amber-900/50 dark:text-amber-400"
                : "border-rose-200 text-rose-600 dark:border-rose-900/50 dark:text-rose-400",
            )}
          >
            {deletionPending ? <Clock className="w-4 h-4" /> : <Trash2 className="w-4 h-4" />}
          </Button>
        )}
      </div>
    )}
  </div>
);
