import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Building2, ContactRound, FileText, Globe, Loader2, Mail, MapPin, Phone, TrendingUp } from "lucide-react";
import { format } from "date-fns";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useCrmAccountProfiles, useUpsertCrmAccountProfile } from "@/hooks/useCrmEnterprise";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmNotesPanel } from "@/components/crm/CrmNotesPanel";
import { CrmAttachmentsPanel } from "@/components/crm/CrmAttachmentsPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatNGN } from "@/lib/format";
import type { CrmAccountProfile } from "@/integrations/supabase/appSchema";

export default function CrmAccountDetails() {
  const { id } = useParams();
  const { companyId, roles } = useAuth();
  const canViewInvoices = roles.includes("company_admin") || roles.includes("finance_officer");
  const profilesQuery = useCrmAccountProfiles();
  const upsertProfile = useUpsertCrmAccountProfile();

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

  const activitiesQuery = useQuery({
    queryKey: ["crm-account-activities", companyId, id],
    enabled: Boolean(companyId && id),
    queryFn: async () => {
      const { data, error } = await supabase.from("crm_activities").select("*").eq("company_id", companyId!).eq("customer_id", id!).order("created_at", { ascending: false }).limit(25);
      if (error) throw error;
      return data ?? [];
    },
  });

  const invoicesQuery = useQuery({
    queryKey: ["crm-account-invoices", companyId, id],
    enabled: Boolean(companyId && id && canViewInvoices),
    queryFn: async () => {
      const { data, error } = await supabase.from("invoices").select("id,number,status,total,currency,issue_date").eq("company_id", companyId!).eq("customer_id", id!).order("issue_date", { ascending: false }).limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });

  const profile = profilesQuery.data?.rows.find((p) => p.customer_id === id);
  const [industry, setIndustry] = useState("");
  const [segment, setSegment] = useState("");
  const [website, setWebsite] = useState("");
  const [tier, setTier] = useState<CrmAccountProfile["account_tier"]>("Standard");

  if (accountQuery.isLoading) {
    return <div className="flex items-center justify-center p-16 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading account…</div>;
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

  const saveProfile = async () => {
    try {
      await upsertProfile.mutateAsync({
        customer_id: account.id,
        industry: industry.trim() || profile?.industry || null,
        segment: segment.trim() || profile?.segment || null,
        website: website.trim() || profile?.website || null,
        account_tier: tier,
      });
      toast.success("Account CRM profile updated");
    } catch (err) {
      toast.error("Could not update profile", { description: err instanceof Error ? err.message : "Apply Phase 6 migration first." });
    }
  };

  return (
    <div>
      <CrmNavigation />
      <main className="mx-auto flex max-w-7xl flex-col gap-5 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link to="/app/crm/accounts" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-3.5 w-3.5" /> Accounts / {account.name}
            </Link>
            <div className="mt-1 flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight">{account.name}</h1>
              <Badge variant={account.status === "Active" ? "secondary" : "outline"}>{account.status}</Badge>
              {profile?.account_tier && <Badge variant="outline">{profile.account_tier}</Badge>}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {account.tin && <span className="font-mono">TIN: {account.tin}</span>}
              {account.email && <span className="inline-flex items-center gap-1"><Mail className="h-3.5 w-3.5" />{account.email}</span>}
              {account.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" />{account.phone}</span>}
              {(account.city || account.state) && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{[account.city, account.state].filter(Boolean).join(", ")}</span>}
              {profile?.website && <span className="inline-flex items-center gap-1"><Globe className="h-3.5 w-3.5" />{profile.website}</span>}
            </p>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to={`/app/customers/${account.id}/edit`}>Edit Billing Details</Link>
          </Button>
        </div>

        <Tabs defaultValue="overview" className="space-y-4">
          <TabsList className="flex-wrap">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="activities">Activities ({activitiesQuery.data?.length ?? 0})</TabsTrigger>
            <TabsTrigger value="notes">Notes</TabsTrigger>
            <TabsTrigger value="related">Related</TabsTrigger>
            <TabsTrigger value="documents">Documents</TabsTrigger>
            {canViewInvoices && <TabsTrigger value="invoices">Invoices ({invoicesQuery.data?.length ?? 0})</TabsTrigger>}
          </TabsList>

          <TabsContent value="overview">
            <div className="grid gap-4 lg:grid-cols-3">
              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold">Account Information</CardTitle></CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between"><span className="text-muted-foreground">Industry</span><span>{profile?.industry ?? "—"}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Segment</span><span>{profile?.segment ?? "—"}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Tier</span><span>{profile?.account_tier ?? "Standard"}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">RC Number</span><span className="font-mono text-xs">{account.rc_number ?? "—"}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Buyer Type</span><span className="capitalize">{account.buyer_type ?? "—"}</span></div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold">CRM Classification</CardTitle></CardHeader>
                <CardContent className="space-y-2.5">
                  {profilesQuery.data?.migrationPending ? (
                    <p className="text-xs text-muted-foreground">Apply Phase 6 migration (`crm_account_profiles`) to edit CRM classification sidecar fields.</p>
                  ) : (
                    <>
                      <div className="space-y-1"><Label className="text-xs">Industry</Label><Input className="h-8 text-xs" defaultValue={profile?.industry ?? ""} onChange={(e) => setIndustry(e.target.value)} /></div>
                      <div className="space-y-1"><Label className="text-xs">Segment</Label><Input className="h-8 text-xs" defaultValue={profile?.segment ?? ""} onChange={(e) => setSegment(e.target.value)} /></div>
                      <div className="space-y-1"><Label className="text-xs">Website</Label><Input className="h-8 text-xs" defaultValue={profile?.website ?? ""} onChange={(e) => setWebsite(e.target.value)} /></div>
                      <div className="space-y-1">
                        <Label className="text-xs">Tier</Label>
                        <Select defaultValue={profile?.account_tier ?? "Standard"} onValueChange={(v) => setTier(v as CrmAccountProfile["account_tier"])}>
                          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Standard">Standard</SelectItem>
                            <SelectItem value="Silver">Silver</SelectItem>
                            <SelectItem value="Gold">Gold</SelectItem>
                            <SelectItem value="Enterprise">Enterprise</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <Button size="sm" className="w-full" disabled={upsertProfile.isPending} onClick={() => void saveProfile()}>Save Classification</Button>
                    </>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-2"><CardTitle className="text-sm font-semibold">Related Records</CardTitle></CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex items-center justify-between"><span className="inline-flex items-center gap-2 text-muted-foreground"><ContactRound className="h-4 w-4" /> Contacts</span><Badge variant="secondary">{contactsQuery.data?.length ?? 0}</Badge></div>
                  <div className="flex items-center justify-between"><span className="inline-flex items-center gap-2 text-muted-foreground"><TrendingUp className="h-4 w-4" /> Deals</span><Badge variant="secondary">{dealsQuery.data?.length ?? 0}</Badge></div>
                  <div className="flex items-center justify-between"><span className="inline-flex items-center gap-2 text-muted-foreground"><Building2 className="h-4 w-4" /> Open Activities</span><Badge variant="secondary">{(activitiesQuery.data ?? []).filter((a) => !a.completed_at).length}</Badge></div>
                  {canViewInvoices && (
                    <div className="flex items-center justify-between"><span className="inline-flex items-center gap-2 text-muted-foreground"><FileText className="h-4 w-4" /> Invoices</span><Badge variant="secondary">{invoicesQuery.data?.length ?? 0}</Badge></div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="activities">
            <Card>
              <CardHeader><CardTitle className="text-base">Activities</CardTitle></CardHeader>
              <CardContent className="divide-y divide-border">
                {(activitiesQuery.data ?? []).length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No activities linked to this account.</p> : (activitiesQuery.data ?? []).map((a) => (
                  <div key={a.id} className="flex items-center justify-between py-2.5 text-sm">
                    <div>
                      <p className="font-medium">{a.subject}</p>
                      <p className="text-xs text-muted-foreground">{a.activity_type} · {a.due_at ? format(new Date(a.due_at), "MMM d, yyyy") : format(new Date(a.created_at), "MMM d, yyyy")}</p>
                    </div>
                    <Badge variant={a.completed_at ? "outline" : "secondary"}>{a.completed_at ? "Completed" : "Open"}</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="notes"><CrmNotesPanel link={{ customerId: account.id }} /></TabsContent>

          <TabsContent value="related" className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-base">Contacts ({contactsQuery.data?.length ?? 0})</CardTitle></CardHeader>
              <CardContent className="divide-y divide-border">
                {(contactsQuery.data ?? []).length === 0 ? <p className="py-4 text-xs text-muted-foreground">No contacts yet.</p> : (contactsQuery.data ?? []).map((c) => (
                  <Link key={c.id} to={`/app/crm/contacts/${c.id}`} className="flex items-center justify-between py-2 text-sm hover:text-primary">
                    <span className="font-medium">{c.full_name}</span>
                    <span className="text-xs text-muted-foreground">{c.job_title ?? c.email ?? ""}</span>
                  </Link>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-base">Deals ({dealsQuery.data?.length ?? 0})</CardTitle></CardHeader>
              <CardContent className="divide-y divide-border">
                {(dealsQuery.data ?? []).length === 0 ? <p className="py-4 text-xs text-muted-foreground">No deals yet.</p> : (dealsQuery.data ?? []).map((d) => (
                  <Link key={d.id} to={`/app/crm/deals/${d.id}`} className="flex items-center justify-between py-2 text-sm hover:text-primary">
                    <span className="font-medium">{d.title}</span>
                    <span className="text-xs font-medium tabular-nums">{d.currency} {Number(d.amount).toLocaleString()}</span>
                  </Link>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="documents"><CrmAttachmentsPanel link={{ customerId: account.id }} /></TabsContent>

          {canViewInvoices && (
            <TabsContent value="invoices">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="text-base">Invoices (Read-only summary)</CardTitle>
                  <Button asChild variant="outline" size="sm"><Link to={`/app/invoices?customer=${encodeURIComponent(account.id)}`}>Open in Invoicing</Link></Button>
                </CardHeader>
                <CardContent className="divide-y divide-border">
                  {(invoicesQuery.data ?? []).length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">No invoices issued for this account yet.</p> : (invoicesQuery.data ?? []).map((inv) => (
                    <Link key={inv.id} to={`/app/invoices/${inv.id}`} className="flex items-center justify-between py-2.5 text-sm hover:text-primary">
                      <div>
                        <p className="font-medium">{inv.number}</p>
                        <p className="text-xs text-muted-foreground">{inv.issue_date}</p>
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge variant="outline">{inv.status}</Badge>
                        <span className="font-medium tabular-nums">{formatNGN(Number(inv.total))}</span>
                      </div>
                    </Link>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>
          )}
        </Tabs>
      </main>
    </div>
  );
}
