import { Navigate, Outlet, useLocation } from "react-router-dom";
import { CARD, PageLoading } from "@/components/accounting/AccountingLook";
import { ProShowcase } from "@/components/plan/ProShowcase";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { usePlan } from "@/hooks/usePlan";
import { SETUP_PATH } from "@/lib/crm/setupCatalog";
import { proFeatureFor, type ProPart } from "@/lib/proFeatures";

/** Sales and Accounting pages open only for companies on Pro; the rest see what they do. The database holds the same line. */
export function PlanGate({ part }: { part: ProPart }) {
  const { pro, isError, refetch, state } = usePlan();
  const { pathname } = useLocation();
  if (pro) return <Outlet />;
  if (state && pathname === SETUP_PATH) return <Navigate to="/app/settings?tab=sales-setup" replace />;
  if (state && pathname === "/app/accounting/setup") return <Navigate to="/app/settings?tab=accounting-setup" replace />;
  const feature = proFeatureFor(part, pathname);
  return (
    <div>
      <PageHeader title={feature.title} />
      <div className="px-4 pb-6 pt-3 md:px-8">
        {state ? <ProShowcase part={part} feature={feature} />
          : <div className={CARD}>{isError ? <LoadError subject="your plan" onRetry={() => void refetch()} /> : <PageLoading />}</div>}
      </div>
    </div>
  );
}
