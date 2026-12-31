import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import {
  BarChart3, BookOpen, BookOpenCheck, Building2, CalendarCheck2, ChevronDown, ChevronsLeft, ContactRound, FileText,
  GitBranch, Handshake, Home, Hourglass, Landmark, LayoutDashboard, LineChart, Package, PieChart, ScrollText, Search, UserCog,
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
import { useAccountingSwitch } from "@/hooks/useAccountingSwitch";
import { ProTag } from "@/components/plan/ProTag";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { usePlan } from "@/hooks/usePlan";
import { useCrmCustomModules } from "@/hooks/useCrmCustomModules";
import { modulePath } from "@/lib/crm/customModules";
import { moduleIcon } from "@/lib/crm/moduleIcons";
import { prefersReducedMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";

/** Menu icon colours, dark enough to read on the white menu. The open page's icon is white on the blue highlight. */
const TONES = {
  blue: "text-blue-600 dark:text-blue-400",
  green: "text-emerald-600 dark:text-emerald-400",
  amber: "text-amber-600 dark:text-amber-400",
  violet: "text-violet-600 dark:text-violet-400",
  rose: "text-rose-600 dark:text-rose-400",
  cyan: "text-cyan-600 dark:text-cyan-400",
  orange: "text-orange-600 dark:text-orange-400",
  pink: "text-fuchsia-600 dark:text-fuchsia-400",
  lime: "text-lime-700 dark:text-lime-400",
};

type Item = { title: string; url: string; icon: LucideIcon; tone: string; end?: boolean; pro?: boolean };
type Folder = { title: string; items: Item[]; pro?: boolean };

const FOLDERS_KEY = "tsflow-sidebar-folders";

function readFolders(): Record<string, boolean> {
  try {
    const saved = JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

/** The blue highlight. It glides from the last open page to this one. */
function ActivePill({ lastTop }: { lastTop: MutableRefObject<number | null> }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const pill = ref.current;
    if (!pill) return;
    const top = pill.getBoundingClientRect().top;
    const from = lastTop.current;
    if (from !== null && from !== top && !prefersReducedMotion()) {
      pill.animate?.([{ transform: `translateY(${from - top}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    }
    return () => { lastTop.current = pill.getBoundingClientRect().top || top; };
  }, [lastTop]);
  return <span ref={ref} aria-hidden="true" className="absolute inset-0 rounded-md bg-sidebar-primary shadow-elegant-md" />;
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

  // On Basic, Sales and Accounting stay in sight with a Pro tag; their pages say what they do.
  const { locked } = usePlan();
  const canAccessCrm = crmProfiles.length > 0 || roles.includes("company_admin")
    || roles.includes("staff_user")
    || roles.includes("finance_officer");
  const isCompanyAdmin = roles.includes("company_admin");
  const canAccessAccounting = isCompanyAdmin || roles.includes("finance_officer");
  const { on: accountingOn } = useAccountingSwitch();
  const canManageTeam = isCompanyAdmin || roles.includes("super_admin");
  const canOpenSetup = isCompanyAdmin || Boolean(crmAccess?.canManageProfiles || crmAccess?.canCustomize);
  const canManagePipelines = Boolean(crmAccess?.canManagePipelines);

  const globalItems: Item[] = [
    { title: "Home", url: "/app/dashboard", icon: Home, tone: TONES.blue },
    ...(canAccessCrm ? [{ title: "Activities", url: "/app/crm/activities", icon: CalendarCheck2, tone: TONES.green, pro: locked }] : []),
    { title: "Reports", url: "/app/reports", icon: LineChart, tone: TONES.amber },
    ...(canManageTeam ? [{ title: "Team", url: "/app/team", icon: UserCog, tone: TONES.violet }] : []),
    { title: "Audit Logs", url: "/app/audit-logs", icon: ScrollText, tone: TONES.rose },
  ];

  const folders: Folder[] = [
    ...(canAccessCrm ? [{
      title: "Sales",
      pro: locked,
      items: [
        { title: "Overview", url: "/app/crm", icon: LayoutDashboard, tone: TONES.blue, end: true },
        { title: "Leads", url: "/app/crm/leads", icon: UserPlus, tone: TONES.amber },
        { title: "Contacts", url: "/app/crm/contacts", icon: ContactRound, tone: TONES.green },
        { title: "Accounts", url: "/app/crm/accounts", icon: Building2, tone: TONES.violet },
        { title: "Deals", url: "/app/crm/deals", icon: Handshake, tone: TONES.rose },
        ...visibleModules.map((module) => ({ title: module.label, url: modulePath(module.module_key), icon: moduleIcon(module.icon), tone: TONES.lime })),
        { title: "Sales Reports", url: "/app/crm/reports", icon: BarChart3, tone: TONES.cyan },
        ...(crmAccess?.canReadCustomRecords ? [{ title: "Custom Modules", url: "/app/crm/custom-modules", icon: Package, tone: TONES.orange }] : []),
        // Administrators reach these from Setup; everyone else still needs a way in.
        ...(canManagePipelines && !canOpenSetup ? [{ title: "Pipelines", url: "/app/crm/pipelines", icon: GitBranch, tone: TONES.lime }] : []),
        ...(!canOpenSetup ? [{ title: "Automation", url: "/app/crm/automation", icon: Workflow, tone: TONES.pink }] : []),
      ],
    }] : []),
    {
      title: "Invoicing",
      items: [
        { title: "Invoices", url: "/app/invoices", icon: FileText, tone: TONES.blue },
        { title: "Customers", url: "/app/customers", icon: Users, tone: TONES.green },
        { title: "Products", url: "/app/products", icon: Package, tone: TONES.orange },
      ],
    },
    ...(canAccessAccounting && (accountingOn || locked) ? [{
      title: "Accounting",
      pro: locked,
      items: [
        { title: "Overview", url: "/app/accounting", icon: LayoutDashboard, tone: TONES.blue, end: true },
        { title: "Waiting list", url: "/app/accounting/waiting", icon: Hourglass, tone: TONES.amber },
        { title: "Chart of accounts", url: "/app/accounting/chart-of-accounts", icon: BookOpen, tone: TONES.violet },
        { title: "Journal entries", url: "/app/accounting/journals", icon: BookOpenCheck, tone: TONES.green },
        { title: "Financial reports", url: "/app/accounting/reports", icon: PieChart, tone: TONES.cyan },
        { title: "Accounting setup", url: "/app/accounting/setup", icon: Landmark, tone: TONES.rose },
      ],
    }] : []),
  ];

  // What a Basic company has comes first.
  if (locked) folders.sort((a, b) => Number(Boolean(a.pro)) - Number(Boolean(b.pro)));

  // Custom modules can sit below the fold, so bring the open page's item into sight.
  const menuRef = useRef<HTMLDivElement>(null);
  const pillTop = useRef<number | null>(null);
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
  const isOpen = (folder: Folder) => collapsed || Boolean(term) || (folderState[folder.title] ?? (folder.title !== "Accounting" || pathname.startsWith("/app/accounting")));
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
        {active && <ActivePill lastTop={pillTop} />}
        <SidebarMenuButton asChild tooltip={item.title} isActive={active}>
          <NavLink
            to={item.url}
            end={item.end}
            onClick={closeMobileMenu}
            className="relative flex items-center gap-3 rounded-md text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[active=true]:bg-transparent data-[active=true]:text-sidebar-primary-foreground data-[active=true]:hover:bg-transparent"
            activeClassName="font-medium"
          >
            <item.icon aria-hidden="true" className={cn("h-[1.125rem] w-[1.125rem] shrink-0 fill-current [fill-opacity:0.14]", active ? "text-sidebar-primary-foreground" : item.tone)} />
            <span>{item.title}</span>
            {item.pro && <ProTag className="ml-auto group-data-[collapsible=icon]:hidden" />}
          </NavLink>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  };

  return (
    <Sidebar variant="floating" collapsible="icon" className="p-3 pr-0">
      <SidebarHeader className="h-16 flex-row items-center justify-between rounded-t-2xl bg-sidebar px-4 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-2">
        <Link to="/app/dashboard" onClick={closeMobileMenu} className="flex items-center">
          <BrandMark variant="tenant" size="sm" showText={!collapsed} />
        </Link>
        {!collapsed && !isMobile && (
          <Button type="button" variant="ghost" size="icon" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={toggleSidebar} className="h-8 w-8 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
            <ChevronsLeft className="h-4 w-4" />
          </Button>
        )}
      </SidebarHeader>

      <SidebarContent ref={menuRef} className="gap-0 rounded-b-2xl bg-sidebar px-2 pb-4 group-data-[collapsible=icon]:px-0">
        <SidebarGroup className="py-1"><SidebarMenu className="gap-0.5">{globalItems.map(renderItem)}</SidebarMenu></SidebarGroup>
        <SidebarSeparator className="my-2" />

        <div className="space-y-2 px-2 pb-1">
          <WorkspaceSwitcher collapsed={collapsed} />
          {!collapsed && (
            <div className="relative">
              <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-sidebar-foreground/70" />
              <Input
                type="search" aria-label="Search menu" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)}
                className="h-8 border-sidebar-border bg-sidebar-accent/60 pl-8 text-sm text-sidebar-accent-foreground placeholder:text-sidebar-foreground/70"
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
                  {folder.pro && <ProTag className="ml-auto" />}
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
        <SidebarFooter className="items-center rounded-b-2xl border-t border-sidebar-border bg-sidebar p-2">
          <Button type="button" variant="ghost" size="icon" aria-label="Expand sidebar" title="Expand sidebar" onClick={toggleSidebar} className="h-8 w-8 text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground">
            <ChevronsLeft className="h-4 w-4 rotate-180" />
          </Button>
        </SidebarFooter>
      )}
    </Sidebar>
  );
}
