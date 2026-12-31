import { ArrowLeft, Lock, Search, X } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { ProTag } from "@/components/plan/ProTag";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FROM_SETUP, setupItemPath, type SetupCategory } from "@/lib/crm/setupCatalog";
import { cn } from "@/lib/utils";

export function CrmSetupHeader({ home, away = "/app/crm", search, onSearchChange, onBackToSetup }: {
  home: boolean;
  /** Where the back arrow goes when Setup was opened directly. */
  away?: string;
  search: string;
  onSearchChange: (value: string) => void;
  onBackToSetup: () => void;
}) {
  const navigate = useNavigate();
  // React Router numbers its history entries; 0 means Setup was opened directly.
  const leave = () => {
    if (window.history.state?.idx > 0) navigate(-1);
    else navigate(away);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border bg-card px-4 py-4 md:px-8">
      <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={home ? "Leave Setup" : "Back to all settings"} onClick={home ? leave : onBackToSetup}>
        <ArrowLeft className="h-5 w-5" />
      </Button>
      <h1 className="text-2xl font-semibold">Setup</h1>
      <div className="relative w-full sm:ml-4 sm:w-80">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input id="crm-settings-search" aria-label="Search Setup" placeholder="Search Setup" className="h-9 px-9" value={search} onChange={(event) => onSearchChange(event.target.value)} />
        {search && (
          <button type="button" aria-label="Clear search" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground" onClick={() => onSearchChange("")}>
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

/** On Basic (`locked`) the page keeps its arrangement; what needs Pro is shown but cannot be opened. */
export function CrmSetupGrid({ categories, onOpen, locked = false }: { categories: SetupCategory[]; onOpen: () => void; locked?: boolean }) {
  return (
    <div className="gap-5 sm:columns-2 lg:columns-3 2xl:columns-4">
      {categories.map(({ title, icon: Icon, tone, items }) => {
        const allPro = locked && items.every((item) => !item.basic);
        return <Card key={title} className="mb-5 break-inside-avoid rounded-xl p-5">
          <div className="mb-2 flex items-center gap-3">
            <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", tone)}><Icon aria-hidden="true" className="h-5 w-5" /></span>
            <h2 className="text-base font-semibold">{title}</h2>
            {allPro && <ProTag className="ml-auto" />}
          </div>
          <ul className="sm:pl-12">
            {items.map((item) => (
              <li key={item.id}>
                {locked && !item.basic ? (
                  <span title={`${item.description} Part of Pro.`} className="flex cursor-not-allowed items-center gap-2 py-2 text-sm text-muted-foreground">
                    <Lock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{item.label}
                    {allPro ? <span className="sr-only">, part of Pro</span> : <ProTag className="ml-auto" />}
                  </span>
                ) : (
                  <Link to={setupItemPath(item)} state={item.to ? FROM_SETUP : undefined} title={item.description} onClick={onOpen} className="block rounded py-2 text-sm text-foreground/90 hover:text-primary hover:underline">
                    {item.label}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </Card>;
      })}
    </div>
  );
}

/** Keeps every setting one click away while a setting is open. */
export function CrmSetupMenu({ categories, activeId }: { categories: SetupCategory[]; activeId?: string }) {
  return (
    <nav aria-label="Setup" className="sticky top-20 hidden max-h-[calc(100svh-6rem)] w-60 shrink-0 space-y-4 overflow-y-auto lg:block">
      {categories.map(({ title, items }) => (
        <div key={title}>
          <p className="px-3 pb-1 text-xs font-semibold text-muted-foreground">{title}</p>
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <Link
                  to={setupItemPath(item)}
                  state={item.to ? FROM_SETUP : undefined}
                  aria-current={item.id === activeId ? "page" : undefined}
                  className={cn("block rounded-md px-3 py-1.5 text-sm hover:bg-muted", item.id === activeId && "bg-primary/10 font-medium text-primary")}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
