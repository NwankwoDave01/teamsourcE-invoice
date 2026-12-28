import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Mail, MapPin, Pencil, Phone } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useCanCompleteCrmActivity } from "@/hooks/useCanCompleteCrmActivity";
import { useCrmAccountProfiles } from "@/hooks/useCrmEnterprise";
import { useCrmAccountActivities, useCrmNextActivity } from "@/hooks/useCrmNextActivity";
import { useMarkActivityDone } from "@/hooks/useMarkActivityDone";
import { CrmAccountProfileDialog } from "@/components/crm/CrmAccountProfileDialog";
import { CrmDetailsCard, CrmRecordLayout, CrmRelatedCard, PanelPill } from "@/components/crm/CrmRecordLayout";
import { CrmTimeline } from "@/components/crm/CrmTimeline";
import { LoadError } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { invoiceStage, type StateInvoice } from "@/lib/invoiceState";
import { formatCurrency } from "@/lib/format";

export default function CrmAccountDetails() {
  const { id } = useParams();
  const { companyId, roles } = useAuth();
  const canViewInvoices = roles.includes("company_admin") || roles.includes("finance_officer");
  const profilesQuery = useCrmAccountProfiles();

  const accountQuery = useQuery({
    queryKey: ["crm-account-detail", companyId, id],
    enabled: Boolean(companyId && id),
    queryFn: async () => {
      const { data, error } = await supabase.from("customers").select("*").eq("company_id", companyId!).eq("id", id!).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const contactsQuery = useQuery({
    queryKey: ["crm-account-contacts", companyId, id],
    enabled: Boolean(companyId && id),
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_contacts").select("*").eq("company_id", companyId!).eq("customer_id", id!).order("is_primary", { ascending: false }).order("full_name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const dealsQuery = useQuery({
    queryKey: ["crm-account-deals", companyId, id],
    enabled: Boolean(companyId && id),
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_deals").select("*").eq("company_id", companyId!).eq("account_id", id!).order("created_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const activitiesQuery = useCrmAccountActivities(id);
  const nextQuery = useCrmNextActivity("customer_id", id);
  const canCompleteActivity = useCanCompleteCrmActivity();
  const { markDone, isSaving } = useMarkActivityDone();
  const [profileOpen, setProfileOpen] = useState(false);

  const invoicesQuery = useQuery({
    queryKey: ["crm-account-invoices", companyId, id],
    enabled: Boolean(companyId && id && canViewInvoices),
    queryFn: async () => {
      const { data, error } = await supabase.from("invoices").select("*").eq("company_id", companyId!).eq("customer_id", id!).order("issue_date", { ascending: false }).limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });

  const profile = profilesQuery.data?.rows.find((p) => p.customer_id === id);
  if (accountQuery.isLoading) {
    return <div className="flex items-center justify-center p-16 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading account…</div>;
  }

  if (accountQuery.isError && !accountQuery.data) {
    return <div className="p-8"><Card><LoadError subject="this account" onRetry={() => void accountQuery.refetch()} retrying={accountQuery.isFetching} /></Card></div>;
  }

  const account = accountQuery.data;
  if (!account) {
    return (
      <div className="p-8">
        <Button asChild variant="ghost" size="sm"><Link to="/app/crm/accounts"><ArrowLeft className="mr-1.5 h-4 w-4" /> Back to Accounts</Link></Button>
        <Card className="mt-4 p-8 text-center text-sm text-muted-foreground">Account not found or not accessible.</Card>
      </div>
    );
  }

  const canEditProfile = Boolean(profilesQuery.data) && !profilesQuery.data?.migrationPending;

  return (
    <>
      <CrmRecordLayout
        backTo="/app/crm/accounts"
        backLabel="Accounts"
        title={account.name}
        avatar
        pills={<>
          {account.status !== "Active" && <PanelPill>{account.status}</PanelPill>}
          {profile?.classification && <PanelPill>{profile.classification}</PanelPill>}
        </>}
        line={<>
          {(account.city || account.state) && <span className="inline-flex items-center gap-1.5"><MapPin aria-hidden className="h-4 w-4 shrink-0" />{[account.city, account.state].filter(Boolean).join(", ")}</span>}
          {account.email && <a className="inline-flex min-w-0 items-center gap-1.5 break-all" href={`mailto:${account.email}`}><Mail aria-hidden className="h-4 w-4 shrink-0" />{account.email}</a>}
          {account.phone && <a className="inline-flex items-center gap-1.5" href={`tel:${account.phone}`}><Phone aria-hidden className="h-4 w-4 shrink-0" />{account.phone}</a>}
        </>}
        actions={<Button asChild variant="outline" size="sm"><Link to={`/app/customers/${account.id}/edit`}>Edit billing details</Link></Button>}
        next={{
          activity: nextQuery.data ?? null, isLoading: nextQuery.isLoading, isError: nextQuery.isError, isSaving,
          onComplete: nextQuery.data && canCompleteActivity(nextQuery.data) ? markDone : undefined,
          emptyMessage: "Nothing planned with this company.",
        }}
        link={{ customerId: account.id }}
        history={{ content: activitiesQuery.isLoading ? <p className="py-6 text-sm text-muted-foreground">Loading activity…</p>
              : activitiesQuery.isError ? <LoadError subject="activity" onRetry={() => void activitiesQuery.refetch()} retrying={activitiesQuery.isFetching} />
                : (
                  <CrmTimeline
                    emptyMessage="No activity linked to this account yet."
                    onComplete={markDone}
                    isSaving={isSaving}
                    items={(activitiesQuery.data ?? []).map((activity) => ({
                      id: activity.id,
                      kind: "activity" as const,
                      title: activity.subject,
                      description: activity.details,
                      occurredAt: activity.created_at,
                      dueAt: activity.due_at,
                      badge: activity.activity_type,
                      completed: Boolean(activity.completed_at),
                      canComplete: canCompleteActivity(activity),
                    }))}
                  />
                ) }}
      >
        <CrmDetailsCard
          title="Details"
          action={canEditProfile && <Button size="sm" variant="ghost" onClick={() => setProfileOpen(true)}><Pencil data-icon="inline-start" />Edit CRM details</Button>}
          facts={[
            { label: "TIN", value: account.tin && <span className="font-mono text-xs">{account.tin}</span> },
            { label: "Industry", value: profile?.industry },
            { label: "Website", value: profile?.website },
            { label: "Classification", value: profile?.classification ?? "Standard" },
            { label: "RC number", value: account.rc_number && <span className="font-mono text-xs">{account.rc_number}</span> },
            { label: "Buyer type", value: account.buyer_type && <span className="capitalize">{account.buyer_type}</span> },
          ]}
        />
        <CrmRelatedCard
          title="Contacts"
          emptyMessage="No contacts yet."
          isLoading={contactsQuery.isLoading}
          isError={contactsQuery.isError}
          items={(contactsQuery.data ?? []).map((contact) => ({ id: contact.id, to: `/app/crm/contacts/${contact.id}`, title: contact.full_name, avatar: true, note: contact.job_title ?? contact.email }))}
        />
        <CrmRelatedCard
          title="Deals"
          emptyMessage="No deals yet."
          isLoading={dealsQuery.isLoading}
          isError={dealsQuery.isError}
          items={(dealsQuery.data ?? []).map((deal) => ({ id: deal.id, to: `/app/crm/deals/${deal.id}`, title: deal.title, detail: <span className="tabular-nums">{formatCurrency(Number(deal.amount), deal.currency, 0)}</span> }))}
        />
        {canViewInvoices && (
          <CrmRelatedCard
            title="Invoices"
            emptyMessage="No invoices issued for this account yet."
            isLoading={invoicesQuery.isLoading}
            isError={invoicesQuery.isError}
            action={<Button asChild variant="ghost" size="sm"><Link to={`/app/invoices?customer=${encodeURIComponent(account.id)}`}>Open in Invoicing</Link></Button>}
            items={(invoicesQuery.data ?? []).map((invoice) => ({
              id: invoice.id,
              to: `/app/invoices/${invoice.id}`,
              title: invoice.number,
              note: invoiceStage(invoice as unknown as StateInvoice).label,
              detail: <span className="font-medium tabular-nums text-foreground">{formatCurrency(Number(invoice.total), invoice.currency)}</span>,
            }))}
          />
        )}
      </CrmRecordLayout>
      {profileOpen && <CrmAccountProfileDialog accountId={account.id} profile={profile} onClose={() => setProfileOpen(false)} />}
    </>
  );
}
