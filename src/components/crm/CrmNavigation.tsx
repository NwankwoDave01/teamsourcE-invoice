import { NavLink } from "@/components/NavLink";
import { useAuth } from "@/contexts/AuthContext";
import { Users, LayoutDashboard, Clock3, ContactRound } from "lucide-react";

const tabs = [
  { label: "Overview", to: "/app/crm", icon: LayoutDashboard, end: true },
  { label: "Leads", to: "/app/crm/leads", icon: Users },
  { label: "Activities", to: "/app/crm/activities", icon: Clock3 },
  { label: "Contacts", to: "/app/customers", icon: ContactRound },
];

export function CrmNavigation() {
  const { roles } = useAuth();
  const canViewCustomers = roles.includes("company_admin") || roles.includes("finance_officer");
  const visibleTabs = canViewCustomers
    ? tabs
    : tabs.filter((tab) => tab.to !== "/app/customers");

  return (
    <nav aria-label="CRM sections" className="flex flex-wrap gap-2 border-b border-border px-6">
      {visibleTabs.map(({ label, to, icon: Icon, end }) => (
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
