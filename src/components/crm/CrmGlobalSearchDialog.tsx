import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, Clock3, ContactRound, TrendingUp, Users, Search } from "lucide-react";
import { useCrmGlobalSearch } from "@/hooks/useCrmEnterprise";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Badge } from "@/components/ui/badge";

interface CrmGlobalSearchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const ENTITY_META = {
  lead: { label: "Leads", icon: Users },
  contact: { label: "Contacts", icon: ContactRound },
  deal: { label: "Deals", icon: TrendingUp },
  account: { label: "Accounts", icon: Building2 },
  activity: { label: "Activities", icon: Clock3 },
} as const;

const QUICK_LINKS = [
  { label: "CRM Dashboard", path: "/app/crm" },
  { label: "Leads", path: "/app/crm/leads" },
  { label: "Contacts", path: "/app/crm/contacts" },
  { label: "Accounts", path: "/app/crm/accounts" },
  { label: "Deals Pipeline", path: "/app/crm/deals" },
  { label: "Activities", path: "/app/crm/activities" },
  { label: "CRM Reports & Analytics", path: "/app/crm/reports" },
  { label: "Workflow Automation", path: "/app/crm/automation" },
  { label: "CRM Setup Centre", path: "/app/crm/setup" },
];

export function CrmGlobalSearchDialog({ open, onOpenChange }: CrmGlobalSearchDialogProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const searchQuery = useCrmGlobalSearch(query, open);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  const go = (path: string) => {
    onOpenChange(false);
    setQuery("");
    navigate(path);
  };

  const results = searchQuery.data?.results ?? [];
  const grouped = (["lead", "account", "contact", "deal", "activity"] as const)
    .map((type) => ({ type, items: results.filter((r) => r.entity_type === type) }))
    .filter((g) => g.items.length > 0);

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput
        placeholder="Search leads, contacts, accounts, deals, activities…"
        value={query}
        onValueChange={setQuery}
      />
      <CommandList>
        {query.trim().length >= 2 && searchQuery.isFetching && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Search className="h-3.5 w-3.5 animate-pulse" /> Searching CRM records…
          </div>
        )}

        {query.trim().length >= 2 && !searchQuery.isFetching && grouped.length === 0 && (
          <CommandEmpty>No matching CRM records found for &ldquo;{query.trim()}&rdquo;.</CommandEmpty>
        )}

        {grouped.map((group) => {
          const meta = ENTITY_META[group.type];
          const Icon = meta.icon;
          return (
            <CommandGroup key={group.type} heading={meta.label}>
              {group.items.map((item) => (
                <CommandItem
                  key={`${item.entity_type}-${item.entity_id}`}
                  value={`${item.entity_type} ${item.title} ${item.subtitle ?? ""}`}
                  onSelect={() => go(item.path)}
                  className="flex items-center justify-between gap-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{item.title}</p>
                      {item.subtitle && <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>}
                    </div>
                  </div>
                  {item.badge && <Badge variant="secondary" className="shrink-0 text-[10px]">{item.badge}</Badge>}
                </CommandItem>
              ))}
            </CommandGroup>
          );
        })}

        {grouped.length > 0 && <CommandSeparator />}

        <CommandGroup heading="Quick navigation">
          {QUICK_LINKS.map((link) => (
            <CommandItem key={link.path} value={link.label} onSelect={() => go(link.path)}>
              {link.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
