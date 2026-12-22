import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { Loader2 } from "lucide-react";
import { useCrmAccess } from "@/hooks/useCrmAccess";

export function ProtectedRoute({ requireSuperAdmin = false, requireCrmAccess = false, requireCrmSettings = false, requireCrmCustomRecordsAccess = false, requireAccountingAccess = false }: { requireSuperAdmin?: boolean; requireCrmAccess?: boolean; requireCrmSettings?: boolean; requireCrmCustomRecordsAccess?: boolean; requireAccountingAccess?: boolean }) {
  const {
    user,
    mfaRequired,
    loading,
    authError,
    membershipError,
    refreshNotice,
    refreshNoticeKind,
    refreshSession,
    refreshMembership,
    isSuperAdmin,
    companyId,
    roles,
  } = useAuth();
  const location = useLocation();
  const crmAccess = useCrmAccess(requireCrmAccess || requireCrmSettings || requireCrmCustomRecordsAccess);

  if (authError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background px-4 text-center">
        <p role="alert" className="text-sm text-destructive">{authError}</p>
        <button className="text-sm underline" onClick={() => void refreshSession(false, Boolean(user)).catch(() => undefined)}>Retry session check</button>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (user && membershipError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background px-4 text-center">
        <p role="alert" className="text-sm text-destructive">{membershipError}</p>
        <button className="text-sm underline" onClick={() => void refreshMembership()}>Retry company access check</button>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth/login" state={{ from: location.pathname }} replace />;
  }

  if (mfaRequired) return <Navigate to="/auth/mfa" state={{ from: location.pathname }} replace />;

  if ((requireCrmAccess || requireCrmSettings || requireCrmCustomRecordsAccess) && crmAccess.isLoading) {
    return <div className="flex min-h-screen items-center justify-center bg-background"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  if (requireSuperAdmin && !isSuperAdmin) {
    return <Navigate to={companyId ? "/app/dashboard" : "/auth/login"} replace />;
  }

  if (requireCrmAccess && (!crmAccess.data?.canAccess || crmAccess.isError)) {
    return <Navigate to={companyId ? "/app/dashboard" : isSuperAdmin ? "/admin/overview" : "/auth/login"} replace />;
  }

  if (requireCrmSettings && (!crmAccess.data?.canManageProfiles && !crmAccess.data?.canCustomize || crmAccess.isError)) {
    return <Navigate to="/app/crm" replace />;
  }

  if (requireCrmCustomRecordsAccess && (!crmAccess.data?.canReadCustomRecords || crmAccess.isError)) {
    return <Navigate to="/app/crm" replace />;
  }

  if (requireAccountingAccess
    && !(companyId && (roles.includes("company_admin") || roles.includes("finance_officer")))) {
    return <Navigate to={companyId ? "/app/dashboard" : isSuperAdmin ? "/admin/overview" : "/auth/login"} replace />;
  }

  if (!requireSuperAdmin && !companyId && !isSuperAdmin) {
    return <Navigate to="/auth/login" state={{ reason: "no_active_membership" }} replace />;
  }

  return (
    <>
      {refreshNotice && (
        <div role="status" className="fixed bottom-4 right-4 z-50 flex max-w-lg items-center gap-3 rounded-md border bg-background p-3 text-sm shadow-lg">
          <span>{refreshNotice}</span>
          <button
            className="shrink-0 underline"
            onClick={() => void (refreshNoticeKind === "membership"
              ? refreshMembership()
              : refreshSession(false, true)).catch(() => undefined)}
          >
            Retry
          </button>
        </div>
      )}
      <Outlet />
    </>
  );
}
