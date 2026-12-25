import { useMemo, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import { TenantSidebar } from "@/components/shell/TenantSidebar";
import { PageTitleSlotContext } from "@/components/shell/pageTitleSlot";
import { SETUP_PATH } from "@/lib/crm/setupCatalog";
import { TopBar } from "@/components/shell/TopBar";
import { useAuth } from "@/contexts/AuthContext";
import CompanyOnboarding from "@/pages/tenant/onboarding/CompanyOnboarding";
import { Loader2 } from "lucide-react";

function TenantShell() {
  const { isMobile } = useSidebar();
  const { pathname } = useLocation();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const titleSlot = useMemo(() => ({ slot, setSlot }), [slot]);
  // Setup has its own menu, so it takes the full width on larger screens.
  const showSidebar = isMobile || pathname !== SETUP_PATH;

  return (
    <PageTitleSlotContext.Provider value={titleSlot}>
      <div className="app-shell flex min-h-svh w-full bg-background">
        {showSidebar && <TenantSidebar />}
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar variant="tenant" />
          <main className="min-w-0 flex-1 overflow-x-clip">
            <Outlet />
          </main>
        </div>
      </div>
    </PageTitleSlotContext.Provider>
  );
}

export default function TenantLayout() {
  const { loading, user, companyId, isSuperAdmin } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (user && !companyId && !isSuperAdmin) {
    return <CompanyOnboarding />;
  }

  return (
    <SidebarProvider>
      <TenantShell />
    </SidebarProvider>
  );
}
