import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { IdleSession } from "@/components/auth/IdleSession";
import NotFound from "./pages/NotFound";
import LandingPage from "./pages/LandingPage";
import ApiDocs from "./pages/ApiDocs";
import SLA from "./pages/SLA";
import PrivacyPolicy from "./pages/PrivacyPolicy";
import InsightsPage from "./pages/InsightsPage";
import BlogArticlePage from "./pages/BlogArticlePage";

import TenantLayout from "./layouts/TenantLayout";
import AdminLayout from "./layouts/AdminLayout";

import Login from "./pages/auth/Login";
import ConfirmSignup from "./pages/auth/ConfirmSignup";
import Signup from "./pages/auth/Signup";
import AcceptInvitation from "./pages/auth/AcceptInvitation";
import Mfa from "./pages/auth/Mfa";

import Dashboard from "./pages/tenant/Dashboard";
import Customers from "./pages/tenant/Customers";
import CreateCustomer from "./pages/tenant/customers/CreateCustomer";
import EditCustomer from "./pages/tenant/customers/EditCustomer";
import CustomerDetails from "./pages/tenant/customers/CustomerDetails";
import Products from "./pages/tenant/Products";
import CreateProduct from "./pages/tenant/products/CreateProduct";
import EditProduct from "./pages/tenant/products/EditProduct";
import Invoices from "./pages/tenant/Invoices";
import CreateInvoice from "./pages/tenant/CreateInvoice";
import InvoiceDetails from "./pages/tenant/InvoiceDetails";
import Reports from "./pages/tenant/Reports";
import Team from "./pages/tenant/Team";
import TenantSettings from "./pages/tenant/Settings";
import AuditLogs from "./pages/tenant/AuditLogs";
import ChartOfAccounts from "./pages/tenant/ChartOfAccounts";
import AccountingSetup from "./pages/tenant/AccountingSetup";
import AccountingOverview from "./pages/tenant/AccountingOverview";
import RecordExpense from "./pages/tenant/RecordExpense";
import AccountingReports from "./pages/tenant/AccountingReports";
import JournalEntries from "./pages/tenant/JournalEntries";
import JournalComposer from "./pages/tenant/JournalComposer";
import JournalDetail from "./pages/tenant/JournalDetail";
import AccountingWaiting from "./pages/tenant/AccountingWaiting";
import { PlanGate } from "./components/plan/PlanGate";
import { AccountingGate } from "./components/accounting/AccountingGate";
import CrmDashboard from "./pages/tenant/crm/CrmDashboard";
import CrmLeads from "./pages/tenant/crm/CrmLeads";
import CrmLeadDetails from "./pages/tenant/crm/CrmLeadDetails";
import CrmContacts from "./pages/tenant/crm/CrmContacts";
import CrmContactDetails from "./pages/tenant/crm/CrmContactDetails";
import CrmActivities from "./pages/tenant/crm/CrmActivities";
import CrmDeals from "./pages/tenant/crm/CrmDeals";
import CrmDealDetails from "./pages/tenant/crm/CrmDealDetails";
import CrmPipelines from "./pages/tenant/crm/CrmPipelines";
import CrmSetup from "./pages/tenant/crm/CrmSetup";
import CrmCustomModules from "./pages/tenant/crm/CrmCustomModules";
import CrmModuleRecords from "./pages/tenant/crm/CrmModuleRecords";
import CrmModuleRecordDetails from "./pages/tenant/crm/CrmModuleRecordDetails";
import CrmDuplicates from "./pages/tenant/crm/CrmDuplicates";
import CrmAccounts from "./pages/tenant/crm/CrmAccounts";
import CrmAccountDetails from "./pages/tenant/crm/CrmAccountDetails";
import CrmReports from "./pages/tenant/crm/CrmReports";
import CrmAutomation from "./pages/tenant/crm/CrmAutomation";
import PublicWebform from "./pages/PublicWebform";

import AdminOverview from "./pages/admin/Overview";
import AdminCompanies from "./pages/admin/Companies";
import AdminUsers from "./pages/admin/Users";
import AdminInvoiceTraffic from "./pages/admin/InvoiceTraffic";
import AdminIntegrationHealth from "./pages/admin/IntegrationHealth";
import AdminSystemLogs from "./pages/admin/SystemLogs";
import AdminSettings from "./pages/admin/Settings";
import MfaRecovery from "./pages/admin/MfaRecovery";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
    },
  },
});

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter>
        <AuthProvider>
          <IdleSession />
          <Routes>
            <Route path="/" element={<LandingPage />} />
           {/* <Route path="/" element={<Navigate to="/app/dashboard" replace />} />*/}

            <Route path="/auth/login" element={<Login />} />
            <Route path="/auth/signup" element={<Signup />} />
            <Route path="/auth/accept-invite" element={<AcceptInvitation />} />
            <Route path="/auth/confirm" element={<ConfirmSignup />} />
            <Route path="/auth/mfa" element={<Mfa />} />
            <Route path="/api-docs" element={<ApiDocs />} />
            <Route path="/forms/:id" element={<PublicWebform />} />
            <Route path="/sla" element={<SLA />} />
            <Route path="/privacy-policy" element={<PrivacyPolicy />} />
            <Route path="/insights" element={<InsightsPage />} />
            <Route path="/insights/:slug" element={<BlogArticlePage />} />

            <Route element={<ProtectedRoute />}>
              <Route path="/app" element={<TenantLayout />}>
            <Route index element={<Navigate to="/app/dashboard" replace />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route element={<PlanGate part="Sales" />}>
            <Route element={<ProtectedRoute requireCrmAccess />}>
              <Route path="crm" element={<CrmDashboard />} />
              <Route path="crm/leads" element={<CrmLeads />} />
              <Route path="crm/leads/:id" element={<CrmLeadDetails />} />
              <Route path="crm/contacts" element={<CrmContacts />} />
              <Route path="crm/contacts/:id" element={<CrmContactDetails />} />
              <Route path="crm/accounts" element={<CrmAccounts />} />
              <Route path="crm/accounts/:id" element={<CrmAccountDetails />} />
              <Route path="crm/activities" element={<CrmActivities />} />
              <Route path="crm/deals" element={<CrmDeals />} />
              <Route path="crm/deals/:id" element={<CrmDealDetails />} />
              <Route path="crm/duplicates" element={<CrmDuplicates />} />
              <Route path="crm/pipelines" element={<CrmPipelines />} />
              <Route path="crm/reports" element={<CrmReports />} />
              <Route path="crm/automation" element={<CrmAutomation />} />
              <Route element={<ProtectedRoute requireCrmCustomRecordsAccess />}>
                <Route path="crm/custom-modules" element={<CrmCustomModules />} />
                <Route path="crm/modules/:moduleKey" element={<CrmModuleRecords />} />
                <Route path="crm/modules/:moduleKey/:recordId" element={<CrmModuleRecordDetails />} />
              </Route>
              <Route element={<ProtectedRoute requireCrmSettings />}>
                <Route path="crm/setup" element={<CrmSetup />} />
              </Route>
            </Route>
            </Route>
            <Route path="customers" element={<Customers />} />
            <Route path="customers/new" element={<CreateCustomer />} />
            <Route path="customers/:id" element={<CustomerDetails />} />
            <Route path="customers/:id/edit" element={<EditCustomer />} />
            <Route path="products" element={<Products />} />
            <Route path="products/new" element={<CreateProduct />} />
            <Route path="products/:id/edit" element={<EditProduct />} />
            <Route path="invoices" element={<Invoices />} />
            <Route path="invoices/new" element={<CreateInvoice />} />
            <Route path="invoices/:id/edit" element={<CreateInvoice mode="edit" />} />
            <Route path="invoices/:id" element={<InvoiceDetails />} />
            <Route path="reports" element={<Reports />} />
            <Route path="team" element={<Team />} />
            <Route path="settings" element={<TenantSettings />} />
            <Route path="audit-logs" element={<AuditLogs />} />
            <Route element={<ProtectedRoute requireAccountingAccess />}>
            <Route element={<PlanGate part="Accounting" />}>
            <Route element={<AccountingGate />}>
            <Route path="accounting" element={<AccountingOverview />} />
            <Route path="accounting/expenses/new" element={<RecordExpense />} />
            <Route path="accounting/waiting" element={<AccountingWaiting />} />
            <Route path="accounting/reports" element={<AccountingReports />} />
            <Route path="accounting/chart-of-accounts" element={<ChartOfAccounts />} />
            <Route path="accounting/setup" element={<AccountingSetup />} />
            <Route path="accounting/journals" element={<JournalEntries />} />
            <Route path="accounting/journals/new" element={<JournalComposer />} />
            <Route path="accounting/journals/:journalId/edit" element={<JournalComposer />} />
            <Route path="accounting/journals/:journalId" element={<JournalDetail />} />
            </Route>
            </Route>
            </Route>
              </Route>
            </Route>

            <Route element={<ProtectedRoute requireSuperAdmin />}>
              <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<Navigate to="/admin/overview" replace />} />
            <Route path="overview" element={<AdminOverview />} />
            <Route path="companies" element={<AdminCompanies />} />
            <Route path="users" element={<AdminUsers />} />
            <Route path="invoice-traffic" element={<AdminInvoiceTraffic />} />
            <Route path="integration-health" element={<AdminIntegrationHealth />} />
            <Route path="system-logs" element={<AdminSystemLogs />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="mfa-recovery" element={<MfaRecovery />} />
              </Route>
            </Route>

            <Route path="*" element={<NotFound />} />
          </Routes>
        </AuthProvider>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
