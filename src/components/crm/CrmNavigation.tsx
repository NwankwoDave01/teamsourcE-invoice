import { NavLink } from "@/components/NavLink";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import {
  Building2,
  ContactRound,
  GitBranch,
  LayoutDashboard,
  Package,
  TrendingUp,
  Users,
  Clock3,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

type CrmTab = {
  label: string;
  to: string;
  icon: LucideIcon;
  end?: boolean;
};

const baseTabs: CrmTab[] = [
  { label: "Overview", to: "/app/crm", icon: LayoutDashboard, end: true },
  { label: "Leads", to: "/app/crm/leads", icon: Users },
  { label: "Deals", to: "/app/crm/deals", icon: TrendingUp },
  { label: "Contacts", to: "/app/crm/contacts", icon: ContactRound },
  { label: "Activities", to: "/app/crm/activities", icon: Clock3 },
];

const accountTab: CrmTab = {
  label: "Accounts",
  to: "/app/customers",
  icon: Building2,
};

const pipelineTab: CrmTab = {
  label: "Pipelines",
  to: "/app/crm/pipelines",
  icon: GitBranch,
};
const customModulesTab: CrmTab = {
  label: "Custom Modules",
  to: "/app/crm/custom-modules",
  icon: Package,
};

export function CrmNavigation() {
  const { roles } = useAuth();
  const crmAccess = useCrmAccess();

  const canViewAccounts =
    roles.includes("company_admin") ||
    roles.includes("finance_officer");

  const canManagePipelines = Boolean(crmAccess.data?.canManagePipelines);
  const canReadCustomRecords = Boolean(crmAccess.data?.canReadCustomRecords);

  const tabs: CrmTab[] = [
    ...baseTabs.slice(0, 2),
    ...(canViewAccounts ? [accountTab] : []),
    ...baseTabs.slice(2),
    ...(canManagePipelines ? [pipelineTab] : []),
    ...(canReadCustomRecords ? [customModulesTab] : []),
  ];

  return (
    <nav
      aria-label="CRM sections"
      className="flex flex-wrap gap-2 border-b border-border px-6"
    >
      {tabs.map(({ label, to, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className="inline-flex items-center gap-2 rounded-t-md border-b-2 border-transparent px-3 py-3 text-sm text-muted-foreground transition-colors hover:text-foreground"
          activeClassName="border-primary font-medium text-foreground"
        >
          <Icon aria-hidden="true" className="h-4 w-4" />
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
