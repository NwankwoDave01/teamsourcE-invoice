import { ReactNode, useContext } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { PageTitleSlotContext } from "@/components/shell/pageTitleSlot";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  breadcrumbs?: { label: string; href?: string }[];
  /** The page repeats its actions with PageAction beside its list, so the header keeps only the title when it can. */
  actionsInToolbar?: boolean;
}

/** An action shown beside a list instead of in the page header. Pair with `actionsInToolbar`. */
export function PageAction({ children }: { children: ReactNode }) {
  const { slot } = useContext(PageTitleSlotContext);
  return slot ? <>{children}</> : null;
}

export function PageHeader({ title, description, actions, breadcrumbs, actionsInToolbar }: PageHeaderProps) {
  const { slot } = useContext(PageTitleSlotContext);
  const hasBreadcrumbs = Boolean(breadcrumbs?.length);
  const inTopBar = slot && createPortal(<h1 className="truncate text-xl font-semibold text-foreground" title={title}>{title}</h1>, slot);
  if (slot && (actionsInToolbar || (!description && !actions && !hasBreadcrumbs))) return inTopBar;

  return (
    <div className={cn(
      "flex flex-col px-4 sm:flex-row sm:justify-between md:px-8",
      slot ? "min-h-[3.25rem] gap-3 pb-1 pt-2 sm:items-center" : "gap-4 py-6 sm:items-end md:py-7",
    )}>
      {inTopBar}
      <div className="min-w-0 space-y-1.5">
        {breadcrumbs && hasBreadcrumbs && (
          <nav className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {breadcrumbs.map((b, i) => (
              <span key={i} className="flex items-center gap-1.5">
                {i > 0 && <span>/</span>}
                {b.href ? <Link to={b.href} className="rounded underline-offset-4 hover:text-foreground hover:underline">{b.label}</Link>
                  : <span className={i === breadcrumbs.length - 1 ? "text-foreground" : ""}>{b.label}</span>}
              </span>
            ))}
          </nav>
        )}
        {!slot && <h1 className="break-words text-2xl font-semibold leading-tight text-foreground">{title}</h1>}
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
