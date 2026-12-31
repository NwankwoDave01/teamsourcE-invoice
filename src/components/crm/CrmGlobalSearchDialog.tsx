import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, Clock3, ContactRound, CornerDownRight, FileText, Package, TrendingUp, Users, Search, type LucideIcon } from "lucide-react";
import { useAccountingSwitch } from "@/hooks/useAccountingSwitch";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmCustomModules } from "@/hooks/useCrmCustomModules";
import { modulePath } from "@/lib/crm/customModules";
import { useCrmGlobalSearch } from "@/hooks/useCrmEnterprise";
import { usePlan } from "@/hooks/usePlan";
import { useCustomers, useInvoices, useProducts } from "@/hooks/useCompanyData";
import {
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { customerPath } from "@/lib/customerPath";
import { ProTag } from "@/components/plan/ProTag";
import { Badge } from "@/components/ui/badge";
import { DialogDescription, DialogTitle } from "@/components/ui/dialog";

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

const MAX_RESULTS = 6;

type SearchItem = { key: string; title: string; subtitle?: string | null; badge?: string | null; path: string };

function usePages() {
  const { roles, crmProfiles = [] } = useAuth();
  const crmAccess = useCrmAccess();
  const { modules } = useCrmCustomModules();
  const { locked } = usePlan();
  const { on: accountingOn } = useAccountingSwitch();
  const isAdmin = roles.includes("company_admin");
  const isFinance = roles.includes("finance_officer");
  const canAccessCrm = crmProfiles.length > 0 || isAdmin || isFinance || roles.includes("staff_user");
  const access = crmAccess.data;

  // Each page keeps the rule the menus use; the routes and server stay authoritative.
  const pages = [
    { label: "Home", path: "/app/dashboard" },
    ...(canAccessCrm ? [
      { label: "CRM Home", path: "/app/crm" },
      { label: "Leads", path: "/app/crm/leads" },
      { label: "Contacts", path: "/app/crm/contacts" },
      { label: "Accounts", path: "/app/crm/accounts" },
      { label: "Deals", path: "/app/crm/deals" },
      ...modules.map((module) => ({ label: module.label, path: modulePath(module.module_key) })),
      { label: "Activities", path: "/app/crm/activities" },
      { label: "CRM Reports", path: "/app/crm/reports" },
      { label: "CRM Automation", path: "/app/crm/automation" },
      ...(isAdmin || access?.canManagePipelines ? [{ label: "CRM Pipelines", path: "/app/crm/pipelines" }] : []),
      ...(access?.canReadCustomRecords ? [{ label: "CRM Custom Modules", path: "/app/crm/custom-modules" }] : []),
      ...(isAdmin || access?.canManageSettings ? [{ label: "CRM Setup", path: "/app/crm/setup" }] : []),
    ] : []),
    { label: "Customers", path: "/app/customers" },
    { label: "Products", path: "/app/products" },
    { label: "Invoices", path: "/app/invoices" },
    { label: "Create invoice", path: "/app/invoices/new" },
    { label: "Reports", path: "/app/reports" },
    ...((isAdmin || isFinance) && accountingOn ? [{ label: "Chart of accounts", path: "/app/accounting/chart-of-accounts" }] : []),
    ...(isAdmin ? [{ label: "Team", path: "/app/team" }] : []),
    { label: "Settings", path: "/app/settings" },
    ...((isAdmin || isFinance) && locked ? [{ label: "Accounting", path: "/app/accounting" }] : []),
  ].map((page) => ({ ...page, needsPro: locked && /^\/app\/(crm|accounting)/.test(page.path) }));
  return pages.sort((a, b) => Number(a.needsPro) - Number(b.needsPro));
}

function ResultGroup({ heading, icon: Icon, items, onSelect }: { heading: string; icon: LucideIcon; items: SearchItem[]; onSelect: (path: string) => void }) {
  if (items.length === 0) return null;
  return (
    <CommandGroup heading={heading}>
      {items.map((item) => (
        <CommandItem key={item.key} value={item.key} onSelect={() => onSelect(item.path)} className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{item.title}</p>
              {item.subtitle && <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>}
            </div>
          </div>
          {item.badge === "Pro" ? <ProTag /> : item.badge && <Badge variant="secondary" className="shrink-0 text-[10px]">{item.badge}</Badge>}
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

/** Mounted only while search is open, so no list is fetched until someone searches. */
function SearchResults({ query, onSelect }: { query: string; onSelect: (path: string) => void }) {
  const term = query.trim().toLowerCase();
  const searching = term.length >= 2;
  const pages = usePages();
  const { pro } = usePlan();
  const crmQuery = useCrmGlobalSearch(query, searching && pro);
  const customersQuery = useCustomers();
  const invoicesQuery = useInvoices();
  const productsQuery = useProducts();

  const invoices = useMemo<SearchItem[]>(() => !searching ? [] : (invoicesQuery.data ?? [])
    .filter((invoice) => invoice.number.toLowerCase().includes(term) || invoice.customer_name.toLowerCase().includes(term))
    .slice(0, MAX_RESULTS)
    .map((invoice) => ({ key: `invoice-${invoice.id}`, title: invoice.number, subtitle: invoice.customer_name, path: `/app/invoices/${invoice.id}` })),
  [invoicesQuery.data, searching, term]);
  const products = useMemo<SearchItem[]>(() => !searching ? [] : (productsQuery.data ?? [])
    .filter((product) => product.name.toLowerCase().includes(term) || (product.sku ?? "").toLowerCase().includes(term))
    .slice(0, MAX_RESULTS)
    .map((product) => ({ key: `product-${product.id}`, title: product.name, subtitle: product.sku, path: `/app/products/${product.id}/edit` })),
  [productsQuery.data, searching, term]);

  // On Pro, customers are found among the sales accounts instead.
  const customers = useMemo<SearchItem[]>(() => !searching || pro ? [] : (customersQuery.data ?? [])
    .filter((customer) => [customer.name, customer.tin, customer.email].some((value) => value?.toLowerCase().includes(term)))
    .slice(0, MAX_RESULTS)
    .map((customer) => ({ key: `customer-${customer.id}`, title: customer.name, subtitle: customer.city, path: customerPath(customer.id, false) })),
  [customersQuery.data, searching, term, pro]);

  const crmResults = searching && pro ? crmQuery.data?.results ?? [] : [];
  const pageItems = pages
    .filter((page) => !term || page.label.toLowerCase().includes(term))
    .map((page) => ({ key: `page-${page.path}`, title: page.label, badge: page.needsPro ? "Pro" : null, path: page.path }));
  const loading = searching && (crmQuery.isLoading || invoicesQuery.isLoading || productsQuery.isLoading || customersQuery.isLoading);
  const failed = searching && (crmQuery.isError || invoicesQuery.isError || productsQuery.isError || customersQuery.isError);
  const resultCount = crmResults.length + customers.length + invoices.length + products.length + pageItems.length;

  return (
    <>
      {(["lead", "account", "contact", "deal", "activity"] as const).map((type) => (
        <ResultGroup
          key={type}
          heading={ENTITY_META[type].label}
          icon={ENTITY_META[type].icon}
          onSelect={onSelect}
          items={crmResults.filter((result) => result.entity_type === type).map((result) => ({
            key: `${type}-${result.entity_id}`, title: result.title, subtitle: result.subtitle, badge: result.badge, path: result.path,
          }))}
        />
      ))}
      <ResultGroup heading="Customers" icon={Users} items={customers} onSelect={onSelect} />
      <ResultGroup heading="Invoices" icon={FileText} items={invoices} onSelect={onSelect} />
      <ResultGroup heading="Products" icon={Package} items={products} onSelect={onSelect} />
      <ResultGroup heading="Go to" icon={CornerDownRight} items={pageItems} onSelect={onSelect} />

      <div role="status" className="text-center text-xs text-muted-foreground">
        {loading && <p className="flex items-center justify-center gap-2 py-4"><Search className="h-3.5 w-3.5 animate-pulse" />Searching…</p>}
        {failed && <p className="px-4 py-4">Some results could not be loaded. Check your connection and try again.</p>}
        {!loading && !failed && resultCount === 0 && <p className="px-4 py-6">Nothing found for &ldquo;{query.trim()}&rdquo;.</p>}
      </div>
    </>
  );
}

export function CrmGlobalSearchDialog({ open, onOpenChange }: CrmGlobalSearchDialogProps) {
  const navigate = useNavigate();
  const { locked } = usePlan();
  const [query, setQuery] = useState("");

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

  return (
    // Results are already matched above, including on fields that aren't shown (such as email).
    <CommandDialog open={open} onOpenChange={onOpenChange} shouldFilter={false}>
      <DialogTitle className="sr-only">Search</DialogTitle>
      <DialogDescription className="sr-only">Find records, invoices, products and pages.</DialogDescription>
      <CommandInput
        placeholder={locked ? "Search customers, invoices, products, pages…" : "Search customers, deals, invoices, products, pages…"}
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className="max-h-[420px]">
        <SearchResults query={query} onSelect={go} />
      </CommandList>
    </CommandDialog>
  );
}
