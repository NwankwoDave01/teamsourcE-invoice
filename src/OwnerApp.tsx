import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { IdleSession } from "@/components/auth/IdleSession";
import { OwnerGate } from "@/components/owner/OwnerGate";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import OwnerAdmins from "@/pages/owner/Admins";
import OwnerCompanies from "@/pages/owner/Companies";
import OwnerCompany from "@/pages/owner/Company";
import OwnerHome from "@/pages/owner/Home";
import OwnerPrices from "@/pages/owner/Prices";

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false } } });

/** The super admin dashboard. It shares nothing with the customer app but its look and its sign-in. */
export default function OwnerApp() {
  useEffect(() => {
    document.title = "TS-360 Super admin";
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    document.head.append(robots);
    return () => robots.remove();
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <BrowserRouter>
          <AuthProvider>
            <IdleSession everywhere />
            <Routes>
              <Route element={<OwnerGate />}>
                <Route index element={<OwnerHome />} />
                <Route path="companies" element={<OwnerCompanies />} />
                <Route path="companies/:id" element={<OwnerCompany />} />
                <Route path="prices" element={<OwnerPrices />} />
                <Route path="super-admins" element={<OwnerAdmins />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}
