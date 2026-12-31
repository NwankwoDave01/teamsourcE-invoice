import type { ReactNode } from "react";
import { ArrowUpRight, Building2, Calculator, CalendarCheck2, Gem, ShieldCheck, SlidersHorizontal, Stamp, UsersRound, type LucideIcon } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { CARD, PageLoading } from "@/components/accounting/AccountingLook";
import { AccountingSwitchCard } from "@/components/accounting/AccountingSwitchCard";
import { NrsConnectionSettings } from "@/components/nrs/NrsConnectionSettings";
import { ProShowcase } from "@/components/plan/ProShowcase";
import { ProTag } from "@/components/plan/ProTag";
import { CompanySettings } from "@/components/settings/CompanySettings";
import { PlanSettings } from "@/components/settings/PlanSettings";
import { SignInSettings } from "@/components/settings/SignInSettings";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { useAuth } from "@/contexts/AuthContext";
import { useAccountingSwitch } from "@/hooks/useAccountingSwitch";
import { canAccessAccounting } from "@/hooks/useAccountingReports";
import { useCurrentCompany } from "@/hooks/useCompanyData";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { usePlan } from "@/hooks/usePlan";
import { SETUP_PATH } from "@/lib/crm/setupCatalog";
import { planName } from "@/lib/plan";
import { cn } from "@/lib/utils";

type Tab = { id: string; label: string; note: string; icon: LucideIcon; tone: string; pro?: boolean };
type Elsewhere = { label: string; to: string; icon: LucideIcon; tone: string; pro?: boolean };

export default function Settings() {
  const { data: company, isLoading, isError, refetch } = useCurrentCompany();
  const { roles, companyId } = useAuth();
  const crmAccess = useCrmAccess().data;
  const { state, locked } = usePlan();
  const { on: accountingOn } = useAccountingSwitch();
  const [params] = useSearchParams();
  const isCompanyAdmin = roles.includes("company_admin") || roles.includes("super_admin");
  const usesAccounting = canAccessAccounting(roles);
  const salesSetup = roles.includes("company_admin") || Boolean(crmAccess?.canManageProfiles || crmAccess?.canCustomize);

  const tabs: Tab[] = [
    { id: "company", label: "Company", note: "Name, TIN and address", icon: Building2, tone: "text-blue-600" },
    { id: "nrs", label: "NRS", note: "Testing or live, IDs and keys", icon: Stamp, tone: "text-orange-600" },
    ...(usesAccounting ? [{ id: "accounting", label: "Accounting", note: locked ? "Profit and expenses" : "Switch it on or off", icon: Calculator, tone: "text-violet-600", pro: locked }] : []),
    { id: "sign-in", label: "Your sign-in", note: "Two-step sign-in", icon: ShieldCheck, tone: "text-emerald-600" },
    { id: "plan", label: "Your plan", note: state ? planName(state) : "What your company has", icon: Gem, tone: "text-cyan-700" },
  ];
  // On Basic these two open here and only say what Pro would let them set up.
  const elsewhere: Elsewhere[] = [
    ...(isCompanyAdmin ? [{ label: "Team and access", to: "/app/team", icon: UsersRound, tone: "text-violet-600" }] : []),
    ...(salesSetup ? [{ label: "Sales setup", to: locked ? "/app/settings?tab=sales-setup" : SETUP_PATH, icon: SlidersHorizontal, tone: "text-rose-600", pro: locked }] : []),
    ...(usesAccounting && (accountingOn || locked) ? [{ label: "Accounting setup", to: locked ? "/app/settings?tab=accounting-setup" : "/app/accounting/setup", icon: CalendarCheck2, tone: "text-cyan-700", pro: locked }] : []),
  ];
  const asked = params.get("tab");
  const setup = locked && ((asked === "sales-setup" && salesSetup) || (asked === "accounting-setup" && usesAccounting)) ? asked : null;
  const active = setup ?? tabs.find((tab) => tab.id === asked)?.id ?? "company";

  let page: ReactNode;
  if (active === "sales-setup") page = <ProShowcase part="Sales" setup />;
  else if (active === "accounting-setup") page = <ProShowcase part="Accounting" setup />;
  else if (active === "sign-in") page = <SignInSettings />;
  else if (active === "plan") page = <PlanSettings />;
  else if (active === "accounting") page = locked ? <ProShowcase part="Accounting" /> : <AccountingSwitchCard key={companyId} canChange={roles.includes("company_admin")} />;
  else if (!company || company.id !== companyId) page = <div className={CARD}>{isError ? <LoadError subject="your settings" onRetry={() => void refetch()} /> : isLoading ? <PageLoading /> : <p className="p-6 text-sm text-muted-foreground">Your company details are not here yet. Refresh the page.</p>}</div>;
  else if (active === "nrs") page = <NrsConnectionSettings key={company.id} company={company} isAdmin={isCompanyAdmin} />;
  else page = <CompanySettings key={company.id} company={company} canEdit={isCompanyAdmin} />;

  return (
    <div>
      <PageHeader title="Settings" />
      <div className="grid gap-4 px-4 pb-6 pt-3 md:px-8 lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:items-start">
        <nav aria-label="Settings" className={cn(CARD, "min-w-0 p-2 lg:sticky lg:top-20")}>
          <ul className="flex gap-1 overflow-x-auto lg:block lg:space-y-0.5">{tabs.map((tab) => {
            const on = tab.id === active;
            return (
              <li key={tab.id} className="shrink-0"><Link to={tab.id === "company" ? "/app/settings" : `/app/settings?tab=${tab.id}`} aria-current={on ? "page" : undefined} className={cn("flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", on ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                <tab.icon aria-hidden className={cn("h-[1.125rem] w-[1.125rem] shrink-0", !on && tab.tone)} />
                <span className="min-w-0"><span className="flex items-center gap-2 whitespace-nowrap font-semibold">{tab.label}{tab.pro && <ProTag />}</span><span className={cn("hidden text-xs lg:block", on ? "text-primary-foreground/90" : "text-muted-foreground")}>{tab.note}</span></span>
              </Link></li>
            );
          })}</ul>
          {elsewhere.length > 0 && <div className="mt-2 border-t border-border pt-2">
            <p className="hidden px-3 py-1.5 text-xs font-medium text-muted-foreground lg:block">Set up elsewhere</p>
            <ul className="flex gap-1 overflow-x-auto lg:block">{elsewhere.map((item) => {
              const on = Boolean(setup) && item.to.endsWith(`tab=${setup}`);
              return (
                <li key={item.label} className="shrink-0"><Link to={item.to} aria-current={on ? "page" : undefined} className={cn("flex items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", on ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>
                  <item.icon aria-hidden className={cn("h-[1.125rem] w-[1.125rem] shrink-0", !on && item.tone)} />{item.label}
                  {item.pro ? <ProTag className="ml-auto" /> : <ArrowUpRight aria-hidden className="ml-auto h-4 w-4 text-muted-foreground" />}
                </Link></li>
              );
            })}</ul>
          </div>}
        </nav>
        <div className="min-w-0 space-y-4">
          {!isCompanyAdmin && (active === "company" || active === "nrs") && <p className="text-sm text-muted-foreground">You can view these settings. Only a company administrator can change them.</p>}
          <div key={active}>{page}</div>
        </div>
      </div>
    </div>
  );
}
