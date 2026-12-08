import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { fetchAccountingReport, type AccountingReportView } from "@/lib/accounting/reports";
import { getAccountingSettings } from "@/lib/accounting/operations";

export function canAccessAccounting(roles: readonly string[]) {
  return roles.includes("company_admin") || roles.includes("finance_officer");
}

export function useAccountingReport<V extends AccountingReportView>(view: V, enabled = true) {
  const { companyId, roles } = useAuth();
  const allowed = Boolean(companyId) && canAccessAccounting(roles);
  return useQuery({
    queryKey: ["accounting-report", view, companyId],
    queryFn: () => fetchAccountingReport(view, companyId as string),
    enabled: enabled && allowed,
  });
}

export function useAccountingReportSettings(enabled = true) {
  const { companyId, roles } = useAuth();
  return useQuery({
    queryKey: ["accounting-report-settings", companyId],
    queryFn: () => getAccountingSettings(companyId as string),
    enabled: enabled && Boolean(companyId) && canAccessAccounting(roles),
  });
}
