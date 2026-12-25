import { useMemo, useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Building2, Loader2, Mail, MapPin, Phone, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { CrmPagination } from "@/components/crm/CrmPagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCustomers, useCreateCustomer, useTeam } from "@/hooks/useCompanyData";
import { useCrmAccountProfiles, useUpsertCrmAccountProfile } from "@/hooks/useCrmEnterprise";
import type { CrmAccountProfile } from "@/integrations/supabase/appSchema";

const CLASSIFICATION_COLORS: Record<string, string> = {
  Enterprise: "bg-primary/15 text-primary",
  "Mid-Market": "bg-indigo-500/15 text-indigo-700",
  SMB: "bg-sky-500/15 text-sky-700",
  Partner: "bg-amber-500/15 text-amber-700",
  Government: "bg-emerald-500/15 text-emerald-700",
  Standard: "bg-muted text-muted-foreground",
};

export default function CrmAccounts() {
  const [searchParams, setSearchParams] = useSearchParams();
  const customersQuery = useCustomers();
  const profilesQuery = useCrmAccountProfiles();
  const teamQuery = useTeam();
  const createCustomer = useCreateCustomer();
  const upsertProfile = useUpsertCrmAccountProfile();

  const [search, setSearch] = useState("");
  const [classificationFilter, setClassificationFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [createOpen, setCreateOpen] = useState(false);

  const [draft, setDraft] = useState({
    name: "",
    email: "",
    phone: "",
    city: "",
    state: "",
    tin: "",
    industry: "",
    website: "",
    classification: "Standard" as CrmAccountProfile["classification"],
  });

  useEffect(() => {
    if (searchParams.get("create") === "1") {
      setCreateOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete("create");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const customers = customersQuery.data ?? [];
  const profileByCustomer = useMemo(() => {
    const map = new Map<string, CrmAccountProfile>();
    for (const p of profilesQuery.data?.rows ?? []) map.set(p.customer_id, p);
    return map;
  }, [profilesQuery.data]);
  const memberNames = useMemo(
    () => new Map((teamQuery.data?.members ?? []).map((m) => [m.user_id, m.display_name || m.email || "Member"])),
    [teamQuery.data],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      const p = profileByCustomer.get(c.id);
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (classificationFilter !== "all" && (p?.classification ?? "Standard") !== classificationFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q)
        || (c.email?.toLowerCase().includes(q) ?? false)
        || (c.city?.toLowerCase().includes(q) ?? false)
        || (c.tin?.toLowerCase().includes(q) ?? false)
        || (p?.industry?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [customers, profileByCustomer, search, classificationFilter, statusFilter]);

  const pagedRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) return;
    try {
      const created = await createCustomer.mutateAsync({
        name: draft.name.trim(),
        email: draft.email.trim() || null,
        phone: draft.phone.trim() || null,
        city: draft.city.trim() || null,
        state: draft.state.trim() || null,
        tin: draft.tin.trim() || null,
        status: "Active",
        country_code: "NG",
      } as Parameters<typeof createCustomer.mutateAsync>[0]);
      if (created?.id && !profilesQuery.data?.migrationPending && (draft.industry || draft.website || draft.classification !== "Standard")) {
        await upsertProfile.mutateAsync({
          customer_id: created.id,
          industry: draft.industry.trim() || null,
          website: draft.website.trim() || null,
          classification: draft.classification,
        }).catch(() => undefined);
      }
      toast.success(`Account "${draft.name.trim()}" created`);
      setCreateOpen(false);
      setDraft({ name: "", email: "", phone: "", city: "", state: "", tin: "", industry: "", website: "", classification: "Standard" });
    } catch (err) {
      toast.error("Could not create account", { description: err instanceof Error ? err.message : "Check permissions and try again." });
    }
  };

  return (
    <div>
      <PageHeader
        title="Accounts"
        description="Manage company accounts, CRM classifications, and relationships — synced directly with your canonical Customers directory."
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-1.5 h-4 w-4" /> New Account
          </Button>
        }
      />
      <CrmNavigation />
      <main className="flex flex-col gap-4 p-6">
        {profilesQuery.data?.migrationPending && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-4 py-2.5 text-xs text-muted-foreground">
            Showing canonical customer accounts. Apply the Phase 6 migration (`crm_account_profiles`) to store CRM industry, segment, tier, parent hierarchy, and owner sidecar metadata without modifying the invoicing `customers` schema.
          </div>
        )}

        <Card className="flex flex-wrap items-center gap-2 p-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search account name, email, city, TIN, or industry…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="h-9 pl-9"
            />
          </div>
          <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
            <SelectTrigger className="h-9 w-[140px]" aria-label="Account status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="Active">Active</SelectItem>
              <SelectItem value="Invited">Invited</SelectItem>
              <SelectItem value="Disabled">Disabled</SelectItem>
            </SelectContent>
          </Select>
          <Select value={classificationFilter} onValueChange={(v) => { setClassificationFilter(v); setPage(1); }}>
            <SelectTrigger className="h-9 w-[150px]" aria-label="Account classification"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All classifications</SelectItem>
              <SelectItem value="Enterprise">Enterprise</SelectItem>
              <SelectItem value="Mid-Market">Mid-Market</SelectItem>
              <SelectItem value="SMB">SMB</SelectItem>
              <SelectItem value="Partner">Partner</SelectItem>
              <SelectItem value="Government">Government</SelectItem>
              <SelectItem value="Standard">Standard</SelectItem>
            </SelectContent>
          </Select>
        </Card>

        <Card className="overflow-hidden">
          {customersQuery.isLoading ? (
            <div className="flex items-center justify-center gap-2 p-16 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading accounts…
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 p-12 text-center">
              <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <Building2 className="h-5 w-5" />
              </span>
              <p className="font-medium">No accounts match your search</p>
              <Button size="sm" onClick={() => setCreateOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> Add Account</Button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="border-b border-border bg-muted/30 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3 font-medium">Account</th>
                      <th className="px-5 py-3 font-medium">Contact Info</th>
                      <th className="px-5 py-3 font-medium">Location</th>
                      <th className="px-5 py-3 font-medium">Industry / Tier</th>
                      <th className="px-5 py-3 font-medium">CRM Owner</th>
                      <th className="px-5 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedRows.map((acc) => {
                      const prof = profileByCustomer.get(acc.id);
                      const classification = prof?.classification ?? "Standard";
                      return (
                        <tr key={acc.id} className="border-b border-border last:border-0 hover:bg-muted/20">
                          <td className="px-5 py-3">
                            <Link to={`/app/crm/accounts/${acc.id}`} className="font-medium text-primary hover:underline">
                              {acc.name}
                            </Link>
                            {acc.tin && <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">TIN: {acc.tin}</p>}
                          </td>
                          <td className="px-5 py-3 text-xs text-muted-foreground">
                            <div className="flex flex-col gap-0.5">
                              {acc.email && <span className="inline-flex items-center gap-1"><Mail className="h-3 w-3" />{acc.email}</span>}
                              {acc.phone && <span className="inline-flex items-center gap-1"><Phone className="h-3 w-3" />{acc.phone}</span>}
                              {!acc.email && !acc.phone && "—"}
                            </div>
                          </td>
                          <td className="px-5 py-3 text-xs text-muted-foreground">
                            {acc.city || acc.state ? (
                              <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{[acc.city, acc.state].filter(Boolean).join(", ")}</span>
                            ) : "—"}
                          </td>
                          <td className="px-5 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge variant="secondary" className={CLASSIFICATION_COLORS[classification]}>{classification}</Badge>
                              {prof?.industry && <span className="text-xs text-muted-foreground">{prof.industry}</span>}
                            </div>
                          </td>
                          <td className="px-5 py-3 text-xs text-muted-foreground">
                            {prof?.account_owner_id ? memberNames.get(prof.account_owner_id) ?? "Assigned" : "Unassigned"}
                          </td>
                          <td className="px-5 py-3">
                            <Badge variant={acc.status === "Active" ? "secondary" : "outline"}>{acc.status}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <CrmPagination
                page={page}
                pageSize={pageSize}
                totalCount={filtered.length}
                onPageChange={setPage}
                onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
              />
            </>
          )}
        </Card>
      </main>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>New Account</DialogTitle>
            <DialogDescription>Creates a company record in your canonical Customers directory with optional CRM metadata.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreate(e)} className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="acc-name">Company name *</Label>
              <Input id="acc-name" required value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-email">Email</Label>
              <Input id="acc-email" type="email" value={draft.email} onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-phone">Phone</Label>
              <Input id="acc-phone" value={draft.phone} onChange={(e) => setDraft((d) => ({ ...d, phone: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-city">City</Label>
              <Input id="acc-city" value={draft.city} onChange={(e) => setDraft((d) => ({ ...d, city: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-tin">TIN</Label>
              <Input id="acc-tin" value={draft.tin} onChange={(e) => setDraft((d) => ({ ...d, tin: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acc-industry">Industry</Label>
              <Input id="acc-industry" placeholder="e.g. Logistics, Energy" value={draft.industry} onChange={(e) => setDraft((d) => ({ ...d, industry: e.target.value }))} />
            </div>
            <div className="space-y-1.5">
              <Label>Classification</Label>
              <Select value={draft.classification} onValueChange={(v) => setDraft((d) => ({ ...d, classification: v as CrmAccountProfile["classification"] }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Standard">Standard</SelectItem>
                  <SelectItem value="SMB">SMB</SelectItem>
                  <SelectItem value="Mid-Market">Mid-Market</SelectItem>
                  <SelectItem value="Enterprise">Enterprise</SelectItem>
                  <SelectItem value="Partner">Partner</SelectItem>
                  <SelectItem value="Government">Government</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter className="pt-2 sm:col-span-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={createCustomer.isPending}>
                {createCustomer.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Create Account
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
