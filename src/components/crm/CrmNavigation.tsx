import { NavLink } from "@/components/NavLink";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmCustomModules } from "@/hooks/useCrmCustomModules";
import { modulePath } from "@/lib/crm/customModules";
import { moduleIcon } from "@/lib/crm/moduleIcons";
import {
  BarChart3,
  Building2,
  ChevronDown,
  Clock3,
  ContactRound,
  GitBranch,
  LayoutDashboard,
  Package,
  Settings,
  TrendingUp,
  Users,
  Workflow,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

type CrmTab = {
  label: string;
  to: string;
  icon: LucideIcon;
  end?: boolean;
};

/** The CRM menu on phones, where the sidebar is hidden. Larger screens use the sidebar and Setup. */
export function CrmNavigation() {
  const { roles } = useAuth();
  const crmAccess = useCrmAccess();
  const { visibleModules } = useCrmCustomModules();
  const { pathname } = useLocation();

  const canManagePipelines = Boolean(crmAccess.data?.canManagePipelines) || roles.includes("company_admin");
  const canReadCustomRecords = Boolean(crmAccess.data?.canReadCustomRecords);
  const canManageSettings = Boolean(crmAccess.data?.canManageSettings) || roles.includes("company_admin");
  const isFinanceReadOnly = roles.includes("finance_officer") && !roles.includes("company_admin") && !crmAccess.data?.canManagePipelines;
  void isFinanceReadOnly;

  const tabs: CrmTab[] = [
    { label: "Home", to: "/app/crm", icon: LayoutDashboard, end: true },
    { label: "Leads", to: "/app/crm/leads", icon: Users },
    { label: "Contacts", to: "/app/crm/contacts", icon: ContactRound },
    { label: "Accounts", to: "/app/crm/accounts", icon: Building2 },
    { label: "Deals", to: "/app/crm/deals", icon: TrendingUp },
    ...visibleModules.map((module) => ({ label: module.label, to: modulePath(module.module_key), icon: moduleIcon(module.icon) })),
    { label: "Activities", to: "/app/crm/activities", icon: Clock3 },
    { label: "Reports", to: "/app/crm/reports", icon: BarChart3 },
  ];
  const manageItems: CrmTab[] = [
    ...(canManagePipelines ? [{ label: "Pipelines", to: "/app/crm/pipelines", icon: GitBranch }] : []),
    { label: "Automation", to: "/app/crm/automation", icon: Workflow },
    ...(canReadCustomRecords ? [{ label: "Custom Modules", to: "/app/crm/custom-modules", icon: Package }] : []),
    ...(canManageSettings ? [{ label: "Setup", to: "/app/crm/setup", icon: Settings }] : []),
  ];
  const isActive = (to: string) => pathname === to || pathname.startsWith(`${to}/`);
  const activeManageItem = manageItems.find((item) => isActive(item.to));

  return (
    <nav
      aria-label="CRM sections"
      className="relative flex items-center gap-1 overflow-x-auto border-b border-border bg-card/50 px-4 md:hidden"
    >
      {tabs.map(({ label, to, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className="inline-flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          activeClassName="border-primary font-medium text-primary"
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
          {label}
        </NavLink>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 py-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            activeManageItem && "border-primary font-medium text-primary",
          )}
        >
          <Settings aria-hidden="true" className="h-4 w-4" />
          {activeManageItem?.label ?? "Manage"}
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {manageItems.map(({ label, to, icon: Icon }) => (
            <DropdownMenuItem key={to} asChild>
              <Link to={to} aria-current={isActive(to) ? "page" : undefined}><Icon aria-hidden="true" className="mr-2 h-4 w-4" />{label}</Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}
