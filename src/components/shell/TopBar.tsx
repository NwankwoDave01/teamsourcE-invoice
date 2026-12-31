import { useContext, useEffect, useState } from "react";
import { ArrowLeft, BookOpen, CalendarDays, HelpCircle, Keyboard, LogOut, Search, Settings } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { BrandMark } from "@/components/shared/BrandMark";
import { PageTitleSlotContext } from "@/components/shell/pageTitleSlot";
import { ProTag } from "@/components/plan/ProTag";
import { InvoicingBell } from "@/components/shell/InvoicingBell";
import { WorkspaceSwitcher } from "@/components/shell/WorkspaceSwitcher";
import { useAuth } from "@/contexts/AuthContext";
import { useCurrentCompany } from "@/hooks/useCompanyData";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { usePlan } from "@/hooks/usePlan";
import { SETUP_PATH } from "@/lib/crm/setupCatalog";
import { teamRoleLabels } from "@/lib/tenantAdmin";
import { cn } from "@/lib/utils";
import { CrmGlobalSearchDialog } from "@/components/crm/CrmGlobalSearchDialog";
import { CrmQuickCreateMenu } from "@/components/crm/CrmQuickCreateMenu";
import { CrmNotificationsPopover } from "@/components/crm/CrmNotificationsPopover";

/** Shown for pages, such as a single record, that carry their own heading. */
const SECTION_TITLES: Array<[string, string]> = [
  ["/app/dashboard", "Home"],
  ["/app/crm/leads", "Leads"],
  ["/app/crm/contacts", "Contacts"],
  ["/app/crm/accounts", "Accounts"],
  ["/app/crm/deals", "Deals"],
  ["/app/crm", "CRM"],
  ["/app/customers", "Customers"],
  ["/app/products", "Products"],
  ["/app/invoices", "Invoices"],
  ["/app/accounting", "Accounting"],
  ["/app/settings", "Settings"],
];

export function TopBar({ variant = "tenant" }: { variant?: "tenant" | "admin" }) {
  const navigate = useNavigate();
  const isAdmin = variant === "admin";
  const { user, roles, isSuperAdmin, signOut } = useAuth();
  const { data: company } = useCurrentCompany();
  const { data: crmAccess } = useCrmAccess(!isAdmin);
  const { isMobile } = useSidebar();
  const { pathname, state } = useLocation();
  const { setSlot } = useContext(PageTitleSlotContext);
  const [searchOpen, setSearchOpen] = useState(false);
  const { pro, locked } = usePlan();
  const canOpenSetup = roles.includes("company_admin") || Boolean(crmAccess?.canManageProfiles || crmAccess?.canCustomize);
  const canUseCrm = Boolean(crmAccess?.canAccess) || roles.some((role) => ["company_admin", "finance_officer", "staff_user"].includes(role));
  const inSetup = pathname === SETUP_PATH;
  const fromSetup = Boolean((state as { fromSetup?: boolean } | null)?.fromSetup) && !inSetup;
  // The gear opens Setup on both plans; on Basic the Pro items there are locked.
  const settings = canOpenSetup ? { to: SETUP_PATH, label: "Setup" } : { to: "/app/settings", label: "Settings" };
  const settingsActive = pathname === settings.to;
  const sectionTitle = SECTION_TITLES.find(([path]) => pathname === path || pathname.startsWith(`${path}/`))?.[1];
  useEffect(() => () => setSlot(null), [setSlot]);

  const displayName = user?.display_name || user?.email?.split("@")[0] || "User";
  const initials = displayName.split(" ").map((p) => p[0]).join("").slice(0, 2).toUpperCase();

  const handleSignOut = async () => {
    await signOut();
    navigate("/auth/login", { replace: true });
  };

  const tenantRole = roles.find((r) => r === "company_admin")
    || roles.find((r) => r === "finance_officer")
    || roles.find((r) => r === "staff_user");

  const roleLabel = isAdmin || isSuperAdmin
    ? "Super Admin"
    : tenantRole
    ? teamRoleLabels[tenantRole] ?? "Member"
    : "Member";

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-1 bg-background/60 px-3 backdrop-blur-xl sm:gap-3 md:px-6">
      {isAdmin ? (
        <>
          <SidebarTrigger className="text-muted-foreground hover:text-foreground" />
          <Separator orientation="vertical" className="h-6" />
          <WorkspaceSwitcher variant="admin" />
        </>
      ) : isMobile ? (
        <>
          <SidebarTrigger className="shrink-0 text-muted-foreground hover:text-foreground" />
          {fromSetup
            ? <Link to={SETUP_PATH} className="flex min-w-0 items-center gap-1 text-sm font-medium text-primary"><ArrowLeft aria-hidden="true" className="h-4 w-4 shrink-0" />Setup</Link>
            : <span className="min-w-0 truncate text-sm font-semibold">{company?.name ?? "Workspace"}</span>}
        </>
      ) : inSetup ? (
        <Link to="/app/dashboard" aria-label="Go to Home"><BrandMark variant="auth" size="sm" /></Link>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          {fromSetup && (
            <Button asChild variant="ghost" size="sm" className="h-9 shrink-0 gap-1.5 px-2 text-primary">
              <Link to={SETUP_PATH}><ArrowLeft aria-hidden="true" className="h-4 w-4" />Setup</Link>
            </Button>
          )}
          {/* PageHeader fills this in; until it does, the section name shows instead. */}
          <div ref={setSlot} className="peer min-w-0 empty:hidden" />
          <p className="hidden truncate text-xl font-semibold peer-empty:block">{sectionTitle}</p>
        </div>
      )}

      {/* Global Search Trigger */}
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        aria-label={isAdmin ? "Search platform" : locked ? "Search customers, invoices and pages" : "Search customers, deals, invoices and pages"}
        className="relative ml-auto hidden h-10 min-w-0 max-w-md flex-1 items-center rounded-lg border border-input bg-card px-3.5 text-left text-sm text-muted-foreground shadow-elegant-sm transition-colors hover:border-primary/40 lg:flex"
      >
        <Search className="mr-2 h-4 w-4 shrink-0" />
        <span className="truncate">
          {isAdmin ? "Search companies, users, logs…" : locked ? "Search customers and invoices" : "Search customers, invoices, deals"}
        </span>
        <kbd className="ml-auto hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-block">
          ⌘K
        </kbd>
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1.5 lg:ml-0">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Open global search"
          className="h-9 w-9 text-muted-foreground hover:text-foreground lg:hidden"
          onClick={() => setSearchOpen(true)}
        >
          <Search className="h-4 w-4" />
        </Button>

        {!isAdmin && <CrmQuickCreateMenu />}
        {locked && !isAdmin ? <InvoicingBell /> : <CrmNotificationsPopover followUps={!isAdmin && canUseCrm && pro} />}
        {!isAdmin && canUseCrm && (
          <Button asChild variant="ghost" size="icon" className="relative hidden h-9 w-9 text-muted-foreground hover:text-foreground sm:inline-flex">
            <Link to="/app/crm/activities?view=calendar" aria-label={locked ? "Calendar, part of Pro" : "Calendar"} title={locked ? "Calendar, part of Pro" : "Calendar"}><CalendarDays className="h-4 w-4" />{locked && <ProTag className="absolute -right-1 -top-0.5 px-1 text-[8px] leading-3" />}</Link>
          </Button>
        )}

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Help" title="Help" className="hidden h-9 w-9 sm:inline-flex text-muted-foreground hover:text-foreground">
              <HelpCircle className="h-4 w-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-2 p-3 text-xs">
            <p className="text-sm font-semibold">Help &amp; shortcuts</p>
            <div className="flex items-center justify-between rounded bg-muted/50 px-2 py-1.5">
              <span className="inline-flex items-center gap-1.5"><Keyboard className="h-3.5 w-3.5" /> Global search</span>
              <kbd className="rounded border bg-background px-1.5 py-0.5 text-[10px]">⌘K / Ctrl+K</kbd>
            </div>
            <Link to="/api-docs" className="flex items-center gap-1.5 rounded px-2 py-1.5 text-primary hover:bg-muted/50">
              <BookOpen className="h-3.5 w-3.5" /> API Reference Documentation
            </Link>
          </PopoverContent>
        </Popover>

        {!isAdmin && (
          <Button asChild variant="ghost" size="icon" className={cn("h-9 w-9 text-muted-foreground hover:text-foreground [&_svg]:size-5", settingsActive && "bg-primary/10 text-primary hover:text-primary")}>
            <Link to={settings.to} aria-label={settings.label} title={settings.label} aria-current={settingsActive ? "page" : undefined}><Settings /></Link>
          </Button>
        )}

        <Separator orientation="vertical" className="mx-1 hidden h-6 sm:block" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" aria-label={`Account: ${displayName}`} className="h-9 gap-2 px-1.5">
              <Avatar className="h-7 w-7">
                <AvatarFallback className="bg-primary text-primary-foreground text-xs">{initials}</AvatarFallback>
              </Avatar>
              <div className="hidden flex-col items-start text-left leading-tight xl:flex">
                <span className="max-w-[140px] truncate text-xs font-semibold">{displayName}</span>
                <span className="text-[10px] text-muted-foreground">
                  {roleLabel}
                </span>
              </div>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>
              <div className="flex flex-col">
                <span className="text-sm">{displayName}</span>
                <span className="text-xs font-normal text-muted-foreground">{user?.email}</span>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => navigate("/app/settings")}>Preferences</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={handleSignOut}>
              <LogOut className="mr-2 h-4 w-4" />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {!isAdmin && <CrmGlobalSearchDialog open={searchOpen} onOpenChange={setSearchOpen} />}
    </header>
  );
}
