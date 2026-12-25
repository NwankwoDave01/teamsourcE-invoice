import { NavLink } from "@/components/NavLink";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import {
  BarChart3,
  Building2,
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

type CrmTab = {
  label: string;
  to: string;
  icon: LucideIcon;
  end?: boolean;
};

export function CrmNavigation() {
  const { roles } = useAuth();
  const crmAccess = useCrmAccess();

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
    { label: "Activities", to: "/app/crm/activities", icon: Clock3 },
    { label: "Reports", to: "/app/crm/reports", icon: BarChart3 },
    { label: "Automation", to: "/app/crm/automation", icon: Workflow },
    ...(canManagePipelines ? [{ label: "Pipelines", to: "/app/crm/pipelines", icon: GitBranch }] : []),
    ...(canReadCustomRecords ? [{ label: "Custom Modules", to: "/app/crm/custom-modules", icon: Package }] : []),
    ...(canManageSettings ? [{ label: "Setup", to: "/app/crm/setup", icon: Settings }] : []),
  ];

  return (
    <nav
      aria-label="CRM sections"
      className="flex flex-wrap items-center gap-1 overflow-x-auto border-b border-border bg-card/50 px-6"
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
    </nav>
  );
}
