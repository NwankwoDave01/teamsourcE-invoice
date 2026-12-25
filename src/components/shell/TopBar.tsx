import { useState } from "react";
import { ChevronDown, HelpCircle, Search, ShieldCheck, Building2, LogOut, BookOpen, Keyboard } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useAuth } from "@/contexts/AuthContext";
import { useCurrentCompany } from "@/hooks/useCompanyData";
import { teamRoleLabels } from "@/lib/tenantAdmin";
import { CrmGlobalSearchDialog } from "@/components/crm/CrmGlobalSearchDialog";
import { CrmQuickCreateMenu } from "@/components/crm/CrmQuickCreateMenu";
import { CrmNotificationsPopover } from "@/components/crm/CrmNotificationsPopover";

export function TopBar({ variant = "tenant" }: { variant?: "tenant" | "admin" }) {
  const navigate = useNavigate();
  const isAdmin = variant === "admin";
  const { user, roles, isSuperAdmin, signOut } = useAuth();
  const { data: company } = useCurrentCompany();
  const [searchOpen, setSearchOpen] = useState(false);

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
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-1 border-b border-border bg-card px-3 sm:gap-3 md:px-6">
      <SidebarTrigger className="text-muted-foreground hover:text-foreground" />
      <Separator orientation="vertical" className="h-6" />

      {/* Workspace switcher */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="h-9 min-w-0 gap-2 px-2 text-sm font-semibold">
            {isAdmin ? (
              <ShieldCheck className="h-4 w-4 text-success" />
            ) : (
              <Building2 className="h-4 w-4 text-primary" />
            )}
            <span className="max-w-[100px] truncate sm:max-w-[180px]">
              {isAdmin ? "Platform Console" : company?.name ?? "Workspace"}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          {company && (
            <>
              <DropdownMenuLabel>Current workspace</DropdownMenuLabel>
              <div className="px-2 py-1.5 text-xs">
                <p className="font-medium text-foreground">{company.name}</p>
                <p className="text-muted-foreground">{company.plan} · {company.tin}</p>
              </div>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
          <DropdownMenuItem onClick={() => navigate("/app/dashboard")}>
            <Building2 className="mr-2 h-4 w-4" /> Tenant workspace
          </DropdownMenuItem>
          {isSuperAdmin && (
            <DropdownMenuItem onClick={() => navigate("/admin/overview")}>
              <ShieldCheck className="mr-2 h-4 w-4" /> Super Admin console
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Global Search Trigger */}
      <button
        type="button"
        onClick={() => setSearchOpen(true)}
        aria-label={isAdmin ? "Search platform" : "Search customers, deals, invoices and pages"}
        className="relative ml-2 hidden h-9 min-w-0 flex-1 max-w-md items-center rounded-md border border-input bg-background px-3 text-left text-sm text-muted-foreground transition-colors hover:bg-muted/40 lg:flex"
      >
        <Search className="mr-2 h-4 w-4 shrink-0" />
        <span className="truncate">
          {isAdmin ? "Search companies, users, logs…" : "Search customers, deals, invoices, pages…"}
        </span>
        <kbd className="ml-auto hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-block">
          ⌘K
        </kbd>
      </button>

      <div className="ml-auto flex items-center gap-1.5">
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

        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Help" title="Help" className="h-9 w-9 text-muted-foreground hover:text-foreground">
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

        <CrmNotificationsPopover />

        <Separator orientation="vertical" className="mx-1 h-6" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" aria-label={`Account: ${displayName}`} className="h-9 gap-2 px-1.5">
              <Avatar className="h-7 w-7">
                <AvatarFallback className="bg-primary text-primary-foreground text-xs">{initials}</AvatarFallback>
              </Avatar>
              <div className="hidden flex-col items-start text-left leading-tight md:flex">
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
