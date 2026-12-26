import { useEffect, useRef, useState } from "react";
import {
  BarChart3, BookOpen, BookOpenCheck, Building2, CalendarCheck2, ChevronDown, ChevronsLeft, ContactRound, FileText,
  GitBranch, Handshake, Home, Landmark, LayoutDashboard, LineChart, Package, PieChart, ScrollText, Search, UserCog,
  UserPlus, Users, Workflow, type LucideIcon,
} from "lucide-react";
import { NavLink } from "@/components/NavLink";
import { Link, useLocation } from "react-router-dom";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarHeader, SidebarMenu,
  SidebarMenuButton, SidebarMenuItem, SidebarSeparator, useSidebar,
} from "@/components/ui/sidebar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BrandMark } from "@/components/shared/BrandMark";
import { WorkspaceSwitcher } from "@/components/shell/WorkspaceSwitcher";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmCustomModules } from "@/hooks/useCrmCustomModules";
import { modulePath } from "@/lib/crm/customModules";
import { moduleIcon } from "@/lib/crm/moduleIcons";
import { cn } from "@/lib/utils";

type Item = { title: string; url: string; icon: LucideIcon; tone: string; end?: boolean };
type Folder = { title: string; items: Item[] };

const FOLDERS_KEY = "tsflow-sidebar-folders";

function readFolders(): Record<string, boolean> {
  try {
    const saved = JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

export function TenantSidebar() {
  const { state, isMobile, toggleSidebar, setOpenMobile } = useSidebar();
  // The phone menu is an overlay; leave it open and it covers the page just opened.
  const closeMobileMenu = () => setOpenMobile(false);
  const { roles, crmProfiles = [] } = useAuth();
  const { data: crmAccess } = useCrmAccess();
  const { visibleModules } = useCrmCustomModules();
  const collapsed = state === "collapsed" && !isMobile;
  const { pathname } = useLocation();
  const [search, setSearch] = useState("");
  const [folderState, setFolderState] = useState(readFolders);

  const canAccessCrm = crmProfiles.length > 0 || roles.includes("company_admin")
    || roles.includes("staff_user")
    || roles.includes("finance_officer");
  const isCompanyAdmin = roles.includes("company_admin");
  const canAccessAccounting = isCompanyAdmin || roles.includes("finance_officer");
  const canManageTeam = isCompanyAdmin || roles.includes("super_admin");
  const canOpenSetup = isCompanyAdmin || Boolean(crmAccess?.canManageProfiles || crmAccess?.canCustomize);
  const canManagePipelines = Boolean(crmAccess?.canManagePipelines);

  const globalItems: Item[] = [
    { title: "Dashboard", url: "/app/dashboard", icon: Home, tone: "text-sky-300" },
    ...(canAccessCrm ? [{ title: "Activities", url: "/app/crm/activities", icon: CalendarCheck2, tone: "text-emerald-300" }] : []),
    { title: "Reports", url: "/app/reports", icon: LineChart, tone: "text-amber-300" },
    ...(canManageTeam ? [{ title: "Team", url: "/app/team", icon: UserCog, tone: "text-violet-300" }] : []),
    { title: "Audit Logs", url: "/app/audit-logs", icon: ScrollText, tone: "text-rose-300" },
  ];

  const folders: Folder[] = [
    ...(canAccessCrm ? [{
      title: "Sales",
      items: [
        { title: "Overview", url: "/app/crm", icon: LayoutDashboard, tone: "text-sky-300", end: true },
        { title: "Leads", url: "/app/crm/leads", icon: UserPlus, tone: "text-amber-300" },
        { title: "Contacts", url: "/app/crm/contacts", icon: ContactRound, tone: "text-emerald-300" },
        { title: "Accounts", url: "/app/crm/accounts", icon: Building2, tone: "text-violet-300" },
        { title: "Deals", url: "/app/crm/deals", icon: Handshake, tone: "text-rose-300" },
        ...visibleModules.map((module) => ({ title: module.label, url: modulePath(module.module_key), icon: moduleIcon(module.icon), tone: "text-lime-300" })),
        { title: "Sales Reports", url: "/app/crm/reports", icon: BarChart3, tone: "text-cyan-300" },
        ...(crmAccess?.canReadCustomRecords ? [{ title: "Custom Modules", url: "/app/crm/custom-modules", icon: Package, tone: "text-orange-300" }] : []),
        // Administrators reach these from Setup; everyone else still needs a way in.
        ...(canManagePipelines && !canOpenSetup ? [{ title: "Pipelines", url: "/app/crm/pipelines", icon: GitBranch, tone: "text-lime-300" }] : []),
        ...(!canOpenSetup ? [{ title: "Automation", url: "/app/crm/automation", icon: Workflow, tone: "text-fuchsia-300" }] : []),
      ],
    }] : []),
    {
      title: "Invoicing",
      items: [
        { title: "Invoices", url: "/app/invoices", icon: FileText, tone: "text-sky-300" },
        { title: "Customers", url: "/app/customers", icon: Users, tone: "text-emerald-300" },
        { title: "Products", url: "/app/products", icon: Package, tone: "text-orange-300" },
      ],
    },
    ...(canAccessAccounting ? [{
      title: "Accounting",
      items: [
        { title: "Chart of Accounts", url: "/app/accounting/chart-of-accounts", icon: BookOpen, tone: "text-violet-300" },
        { title: "Journal entries", url: "/app/accounting/journals", icon: BookOpenCheck, tone: "text-amber-300" },
        { title: "Financial reports", url: "/app/accounting/reports", icon: PieChart, tone: "text-cyan-300" },
        { title: "Accounting setup", url: "/app/accounting/setup", icon: Landmark, tone: "text-rose-300" },
      ],
    }] : []),
  ];

  // Custom modules can sit below the fold, so bring the open page's item into sight.
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => { menuRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [pathname, visibleModules.length]);

  const isActive = (item: Item) => pathname === item.url || (!item.end && pathname.startsWith(`${item.url}/`));
  const term = search.trim().toLowerCase();
  const matches = (item: Item) => item.title.toLowerCase().includes(term);
  const shownFolders = collapsed || !term
    ? folders
    : folders.map((folder) => ({
      ...folder,
      items: folder.title.toLowerCase().includes(term) ? folder.items : folder.items.filter(matches),
    })).filter((folder) => folder.items.length > 0);

  // Accounting starts closed so Sales and Invoicing fit on one screen.
  const isOpen = (folder: Folder) => collapsed || Boolean(term) || (folderState[folder.title] ?? (folder.title !== "Accounting" || folder.items.some(isActive)));
  const setFolder = (title: string, open: boolean) => {
    const next = { ...folderState, [title]: open };
    setFolderState(next);
    try {
      localStorage.setItem(FOLDERS_KEY, JSON.stringify(next));
    } catch {
      // Private browsing can refuse storage; the folder still opens for now.
    }
  };

  const renderItem = (item: Item) => {
    const active = isActive(item);
    return (
      <SidebarMenuItem key={item.url}>
        <SidebarMenuButton asChild tooltip={item.title} isActive={active}>
          <NavLink
            to={item.url}
            end={item.end}
            onClick={closeMobileMenu}
            className="flex items-center gap-3 rounded-md text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[active=true]:bg-sidebar-primary data-[active=true]:text-sidebar-primary-foreground"
            activeClassName="font-medium"
          >
            <item.icon aria-hidden="true" className={cn("h-4 w-4 shrink-0", active ? "text-sidebar-primary-foreground" : item.tone)} />
            <span>{item.title}</span>
          </NavLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border">
      <SidebarHeader className="h-16 flex-row items-center justify-between bg-sidebar px-4 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-2">
        <Link to="/app/dashboard" onClick={closeMobileMenu} className="flex items-center">
          <BrandMark variant="tenant" size="sm" showText={!collapsed} />
        </Link>
        {!collapsed && !isMobile && (
          <Button type="button" variant="ghost" size="icon" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={toggleSidebar} className="h-8 w-8 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
            <ChevronsLeft className="h-4 w-4" />
          </Button>
        )}
      </SidebarHeader>

      <SidebarContent ref={menuRef} className="gap-0 bg-sidebar px-2 pb-4 group-data-[collapsible=icon]:px-0">
        <SidebarGroup className="py-1"><SidebarMenu className="gap-0.5">{globalItems.map(renderItem)}</SidebarMenu></SidebarGroup>
        <SidebarSeparator className="my-2" />

        <div className="space-y-2 px-2 pb-1">
          <WorkspaceSwitcher collapsed={collapsed} />
          {!collapsed && (
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sidebar-foreground/70" />
              <Input
                type="search" aria-label="Search menu" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)}
                className="h-8 border-sidebar-border bg-sidebar-accent/40 pl-8 text-sm text-sidebar-accent-foreground placeholder:text-sidebar-foreground/70"
              />
            </div>
          )}
        </div>

        {shownFolders.map((folder) => (
          <Collapsible key={folder.title} open={isOpen(folder)} onOpenChange={(open) => setFolder(folder.title, open)} asChild>
            <SidebarGroup className="py-1">
              {!collapsed && (
                <CollapsibleTrigger className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-semibold text-sidebar-accent-foreground outline-none ring-sidebar-ring hover:bg-sidebar-accent focus-visible:ring-2 [&[data-state=closed]>svg]:-rotate-90">
                  <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-sidebar-foreground/70 transition-transform" />
                  {folder.title}
                </CollapsibleTrigger>
              )}
              <CollapsibleContent>
                <SidebarMenu className={cn("gap-0.5", !collapsed && "pl-3 pt-0.5")}>{folder.items.map(renderItem)}</SidebarMenu>
              </CollapsibleContent>
            </SidebarGroup>
          </Collapsible>
        ))}
        {!collapsed && term && shownFolders.length === 0 && <p className="px-4 py-3 text-sm text-sidebar-foreground/70">No menu items match.</p>}
      </SidebarContent>

      {collapsed && (
        <SidebarFooter className="items-center border-t border-sidebar-border bg-sidebar p-2">
          <Button type="button" variant="ghost" size="icon" aria-label="Expand sidebar" title="Expand sidebar" onClick={toggleSidebar} className="h-8 w-8 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
            <ChevronsLeft className="h-4 w-4 rotate-180" />
          </Button>
        </SidebarFooter>
      )}
    </Sidebar>
  );
}
