import {
  LayoutDashboard, Users, Package, FileText, FilePlus2,
  BarChart3, UserCog, Settings, ScrollText, ChevronsLeft,
  ChevronDown, List, UserPlus, PackagePlus,
  BookOpen, BriefcaseBusiness, Building2, Clock3, ContactRound, TrendingUp, GitBranch, Workflow,
} from "lucide-react";
import { NavLink } from "@/components/NavLink";
import { Link, useLocation } from "react-router-dom";
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent,
  SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem,
  SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, useSidebar,
} from "@/components/ui/sidebar";
import {
  Collapsible, CollapsibleContent, CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { BrandMark } from "@/components/shared/BrandMark";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";

const main = [
  { title: "Dashboard", url: "/app/dashboard", icon: LayoutDashboard },
];

const groupedMain = [
  {
    title: "CRM",
    url: "/app/crm",
    icon: BriefcaseBusiness,
    children: [
      { title: "Home", url: "/app/crm", icon: LayoutDashboard, end: true },
      { title: "Leads", url: "/app/crm/leads", icon: Users, end: false },
      { title: "Contacts", url: "/app/crm/contacts", icon: ContactRound, end: false },
      { title: "Accounts", url: "/app/crm/accounts", icon: Building2, end: false },
      { title: "Deals", url: "/app/crm/deals", icon: TrendingUp, end: false },
      { title: "Activities", url: "/app/crm/activities", icon: Clock3, end: true },
      { title: "Reports", url: "/app/crm/reports", icon: BarChart3, end: true },
      { title: "Automation", url: "/app/crm/automation", icon: Workflow, end: true },
      { title: "Pipelines", url: "/app/crm/pipelines", icon: GitBranch, end: false },
    ],
  },
  {
    title: "Customers",
    url: "/app/customers",
    icon: Users,
    children: [
      { title: "All Customers", url: "/app/customers", icon: List, end: true },
      { title: "Add Customer", url: "/app/customers/new", icon: UserPlus, end: true },
    ],
  },
  {
    title: "Products",
    url: "/app/products",
    icon: Package,
    children: [
      { title: "All Products", url: "/app/products", icon: List, end: true },
      { title: "Add Product", url: "/app/products/new", icon: PackagePlus, end: true },
    ],
  },
];

const invoicing = [
  { title: "Invoices", url: "/app/invoices", icon: FileText },
  { title: "Create Invoice", url: "/app/invoices/new", icon: FilePlus2 },
  { title: "Reports", url: "/app/reports", icon: BarChart3 },
];

const admin = [
  { title: "Team", url: "/app/team", icon: UserCog },
  { title: "Settings", url: "/app/settings", icon: Settings },
  { title: "Audit Logs", url: "/app/audit-logs", icon: ScrollText },
];

const accounting = [
  { title: "Chart of Accounts", url: "/app/accounting/chart-of-accounts", icon: BookOpen },
  { title: "Accounting setup", url: "/app/accounting/setup", icon: Settings },
  { title: "Journal entries", url: "/app/accounting/journals", icon: FileText },
  { title: "Financial reports", url: "/app/accounting/reports", icon: BarChart3 },
];

export function TenantSidebar() {
  const { state, toggleSidebar, setOpenMobile } = useSidebar();
  // The phone menu is an overlay; leave it open and it covers the page just opened.
  const closeMobileMenu = () => setOpenMobile(false);
  const { roles, crmProfiles = [] } = useAuth();
  const crmAccess = useCrmAccess();
  const collapsed = state === "collapsed";
  const { pathname } = useLocation();
  const canAccessCrm = crmProfiles.length > 0 || roles.includes("company_admin")
    || roles.includes("staff_user")
    || roles.includes("finance_officer");
  const canManagePipelines = Boolean(crmAccess.data?.canManagePipelines);
  const canReadCustomRecords = Boolean(crmAccess.data?.canReadCustomRecords);
  const canAccessAccounting = roles.includes("company_admin") || roles.includes("finance_officer");
  const canManageTeam = roles.includes("company_admin") || roles.includes("super_admin");
  const adminItems = canManageTeam ? admin : admin.filter((item) => item.url !== "/app/team");

  const renderItems = (items: typeof main) => (
    <SidebarMenu>
      {items.map((item) => {
        const active = pathname === item.url || (item.url !== "/app/invoices" && pathname.startsWith(item.url + "/"));
        return (
          <SidebarMenuItem key={item.url}>
            <SidebarMenuButton asChild tooltip={item.title} isActive={active}>
              <NavLink
                to={item.url}
                onClick={closeMobileMenu}
                end={item.url === "/app/invoices"}
                className="flex items-center gap-3 rounded-md text-sidebar-foreground/90 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                activeClassName="bg-sidebar-accent text-sidebar-accent-foreground font-medium"
              >
                <item.icon className="h-4 w-4 shrink-0" />
                <span>{item.title}</span>
              </NavLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </SidebarMenu>
  );

  const renderGroupedItems = (items: typeof groupedMain) => (
    <SidebarMenu>
      {items.map((item) => {
        const groupActive = pathname === item.url || pathname.startsWith(item.url + "/");
        return (
          <Collapsible key={item.url} asChild defaultOpen={groupActive}>
            <SidebarMenuItem>
              <CollapsibleTrigger asChild>
                <SidebarMenuButton
                  tooltip={item.title}
                  isActive={groupActive}
                  className="flex w-full items-center gap-3 rounded-md text-sidebar-foreground/90 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[state=open]:bg-sidebar-accent/50 [&[data-state=open]>svg.chevron]:rotate-180"
                >
                  <item.icon className="h-4 w-4 shrink-0" />
                  <span className="flex-1 text-left">{item.title}</span>
                  <ChevronDown className="chevron h-3.5 w-3.5 shrink-0 text-sidebar-foreground/70 transition-transform" />
                </SidebarMenuButton>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <SidebarMenuSub>
                  {item.children.map((child) => {
                    const childActive = child.end
                      ? pathname === child.url
                      : pathname === child.url || pathname.startsWith(child.url + "/");
                    return (
                      <SidebarMenuSubItem key={child.url}>
                        <SidebarMenuSubButton asChild isActive={childActive}>
                          <NavLink
                            to={child.url}
                            onClick={closeMobileMenu}
                            end={child.end}
                            className="flex items-center gap-2 text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                            activeClassName="bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                          >
                            <child.icon className="h-3.5 w-3.5 shrink-0" />
                            <span>{child.title}</span>
                          </NavLink>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    );
                  })}
                </SidebarMenuSub>
              </CollapsibleContent>
            </SidebarMenuItem>
          </Collapsible>
        );
      })}
    </SidebarMenu>
  );

  return (
    <Sidebar collapsible="icon" className="border-r border-sidebar-border">
      <SidebarHeader className="border-b border-sidebar-border bg-sidebar px-4 py-5 group-data-[collapsible=icon]:px-2">
        <Link to="/app/dashboard" onClick={closeMobileMenu} className="flex items-center">
          <BrandMark variant="tenant" size="sm" showText={!collapsed} />
        </Link>
      </SidebarHeader>

      <SidebarContent className="bg-sidebar px-2 py-4 group-data-[collapsible=icon]:px-0">
        <SidebarGroup>
          <SidebarGroupLabel className="text-sidebar-foreground/70">Workspace</SidebarGroupLabel>
          <SidebarGroupContent>
            {renderItems(main)}
            {renderGroupedItems(canAccessCrm
              ? groupedMain.map((item) => item.url === "/app/crm"
                ? {
                    ...item,
                    children: [...item.children.filter((child) => child.url !== "/app/crm/pipelines" || canManagePipelines), ...(canReadCustomRecords ? [{ title: "Custom Modules", url: "/app/crm/custom-modules", icon: Package, end: true }] : []), ...(crmProfiles.includes("crm_admin") || roles.includes("company_admin") ? [{ title: "CRM Setup", url: "/app/crm/setup", icon: Settings, end: true }] : [])],
                  }
                : item)
              : groupedMain.filter((item) => item.url !== "/app/crm"))}
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel className="text-sidebar-foreground/70">Invoicing</SidebarGroupLabel>
          <SidebarGroupContent>{renderItems(invoicing)}</SidebarGroupContent>
        </SidebarGroup>
        {canAccessAccounting && (
          <SidebarGroup>
            <SidebarGroupLabel className="text-sidebar-foreground/70">Accounting</SidebarGroupLabel>
            <SidebarGroupContent>{renderItems(accounting)}</SidebarGroupContent>
          </SidebarGroup>
        )}
        <SidebarGroup>
          <SidebarGroupLabel className="text-sidebar-foreground/70">Administration</SidebarGroupLabel>
          <SidebarGroupContent>{renderItems(adminItems)}</SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border bg-sidebar p-3">
        <Button
          type="button" variant="ghost"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={toggleSidebar}
          className="flex h-9 w-full items-center justify-start gap-2 rounded-md px-2 py-1.5 text-xs text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          <ChevronsLeft className={`h-4 w-4 transition-transform ${collapsed ? "rotate-180" : ""}`} />
          {!collapsed && <span>Collapse sidebar</span>}
        </Button>
      </SidebarFooter>
    </Sidebar>
  );
}
