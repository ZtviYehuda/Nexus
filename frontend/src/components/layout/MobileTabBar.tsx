import { Link, useLocation } from "react-router-dom";
import { Menu } from "lucide-react";
import type { ElementType } from "react";
import { cn } from "@/lib/utils";

export interface MobileTab {
  /** Short label, one word if possible */
  label: string;
  path: string;
  icon: ElementType;
}

interface MobileTabBarProps {
  tabs: MobileTab[];
  onOpenMenu: () => void;
  menuOpen: boolean;
}

/**
 * Main navigation on phones and tablets. It is part of the layout flow (not `fixed`), so it never
 * covers page content. Everything that does not fit opens from "עוד", which is the regular side menu.
 */
export function MobileTabBar({ tabs, onOpenMenu, menuOpen }: MobileTabBarProps) {
  const { pathname } = useLocation();
  const item =
    "flex-1 min-w-0 h-14 flex flex-col items-center justify-center gap-1 text-[11px] font-medium cursor-pointer select-none outline-none focus-visible:bg-muted transition-colors [-webkit-tap-highlight-color:transparent]";
  const onTab = tabs.some((tab) => tab.path === pathname);

  return (
    <nav
      id="mobile-bottom-nav"
      aria-label="ניווט ראשי"
      className="lg:hidden flex-none flex items-stretch bg-(--card) border-t border-border/60 px-1 pb-[env(safe-area-inset-bottom,0px)] z-40"
    >
      {tabs.map(({ label, path, icon: Icon }) => {
        const active = pathname === path;
        return (
          <Link
            key={path}
            to={path}
            data-tour={`mnav-${path}`}
            aria-current={active ? "page" : undefined}
            className={cn(item, active ? "text-primary" : "text-muted-foreground active:text-foreground")}
          >
            <Icon className="w-5 h-5 shrink-0" strokeWidth={active ? 2.25 : 1.75} aria-hidden="true" />
            <span className="truncate max-w-full">{label}</span>
          </Link>
        );
      })}
      <button
        type="button"
        onClick={onOpenMenu}
        aria-expanded={menuOpen}
        className={cn(item, !onTab ? "text-primary" : "text-muted-foreground active:text-foreground")}
      >
        <Menu className="w-5 h-5 shrink-0" strokeWidth={!onTab ? 2.25 : 1.75} aria-hidden="true" />
        <span>עוד</span>
      </button>
    </nav>
  );
}
