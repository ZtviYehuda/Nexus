import { PageTab } from "@/components/layout/PageLayout";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";

export function TabItem(props: {
  id?: string;
  label: string;
  active: boolean;
  onClick: () => void;
  className?: string;
  badge?: number;
  icon?: any;
}) {
  return <PageTab {...props} />;
}

export function MobileBottomNavLink({
  id,
  label,
  icon: Icon,
  active,
  onClick,
  badge,
}: {
  id?: string;
  label: string;
  icon: any;
  active: boolean;
  onClick: () => void;
  badge?: number;
}) {
  return (
    <button
      id={id}
      onClick={onClick}
      className={`relative flex flex-col items-center justify-center w-full h-full space-y-1 ${
        active ? "text-primary" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      <div
        className={`p-1.5 rounded-xl transition-all ${active ? "bg-primary/10" : "bg-transparent"}`}
      >
        <Icon className="w-5 h-5" />
      </div>
      <span className="text-[10px] font-bold">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="absolute top-1 right-[calc(50%-18px)] bg-destructive text-destructive-foreground text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center shadow-sm animate-pulse">
          {badge}
        </span>
      )}
      {active && (
        <span className="absolute bottom-0 w-8 h-1 bg-primary rounded-t-full " />
      )}
    </button>
  );
}

export function StatItem({
  label,
  value,
  sub,
  icon: Icon,
  color,
  bgColor,
  className,
}: any) {
  return (
    <Card
      className={cn(
        "group relative overflow-hidden p-3 sm:p-4 rounded-xl sm:rounded-2xl transition-all flex items-center justify-between bg-card/80 border-border/40 hover:bg-accent/30 hover:border-primary/20",
        className,
      )}
    >
      <div className="flex items-center justify-between w-full gap-2">
        <div className="space-y-0.5 text-right min-w-0 flex-1">
          <p className="text-[9px] sm:text-[11px] font-bold text-muted-foreground/80 uppercase tracking-wide leading-none truncate">
            {label}
          </p>
          <p
            className={cn(
              "text-base sm:text-xl font-black tracking-tight leading-none mt-1",
              color || "text-foreground",
            )}
          >
            {value}
          </p>
          {sub && (
            <p className="text-[8px] sm:text-[9px] font-semibold text-muted-foreground/50 leading-none mt-1">
              {sub}
            </p>
          )}
        </div>
        <div
          className={cn(
            "w-8 h-8 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center transition-transform group-hover:scale-105 shrink-0 shadow-sm",
            bgColor,
          )}
        >
          <Icon className={cn("w-4 h-4 sm:w-5 sm:h-5", color)} />
        </div>
      </div>
    </Card>
  );
}
