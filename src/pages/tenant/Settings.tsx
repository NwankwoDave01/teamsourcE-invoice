import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCurrentCompany, useUpdateCompany, type DBCompany } from "@/hooks/useCompanyData";
import { useAuth } from "@/contexts/AuthContext";
import { AccountingSwitchCard } from "@/components/accounting/AccountingSwitchCard";
import { canAccessAccounting } from "@/hooks/useAccountingReports";
import { NrsConnectionSettings } from "@/components/nrs/NrsConnectionSettings";
import { NrsPlaceFields } from "@/components/nrs/NrsPlaceFields";
import { companySaveError } from "@/lib/companySaveError";
import { toast } from "sonner";
import { Link, useSearchParams } from "react-router-dom";

const FIELDS = [
  "name", "tin", "industry", "legal_name", "rc_number", "vat_number", "email", "phone", "address_line1",
  "address_line2", "city", "state", "lga", "postcode", "country_code", "industry_code",
] as const;
type CompanyForm = Record<(typeof FIELDS)[number], string>;

function formFrom(company: DBCompany | null | undefined): CompanyForm {
  const form = Object.fromEntries(FIELDS.map((key) => [key, company?.[key] ?? ""])) as CompanyForm;
  return { ...form, country_code: form.country_code || "NG" };
}

export default function Settings() {
  const { data: company, isLoading } = useCurrentCompany();
  const update = useUpdateCompany();
  const { roles, user, companyId } = useAuth();
  const [searchParams] = useSearchParams();
  const isCompanyAdmin = roles.includes("company_admin") || roles.includes("super_admin");
  const canUseAccounting = canAccessAccounting(roles);
  const [form, setForm] = useState<CompanyForm>(() => formFrom(null));

  useEffect(() => {
    if (company) setForm(formFrom(company));
  }, [company]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!company || !isCompanyAdmin) return;
    try {
      await update.mutateAsync({ id: company.id, ...form });
      toast.success("Company details saved");
    } catch (error) {
      toast.error("Company details not saved", { description: companySaveError(error) });
    }
  };

  const text = (key: keyof CompanyForm, label: string, placeholder?: string, type = "text") => (
    <div className="space-y-1.5">
      <Label htmlFor={`company-${key}`} className="text-xs font-medium text-muted-foreground">{label}</Label>
      <Input id={`company-${key}`} type={type} value={form[key]} placeholder={placeholder}
        onChange={(event) => setForm((prev) => ({ ...prev, [key]: event.target.value }))} />
    </div>
  );

  const loading = (
    <Card className="flex items-center justify-center py-12 text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading…
    </Card>
  );

  return (
    <div>
      <PageHeader title="Settings" description="Your company details, NRS connection and accounting." />
      <div className="p-6">
        <Card className="mb-4 flex flex-col gap-3 p-5 shadow-elegant-sm sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-semibold">Two-step sign-in</h3>
            <p className="text-sm text-muted-foreground">Protect {user?.email} with a code from an app on your phone.</p>
          </div>
          <Button asChild variant="outline"><Link to="/auth/mfa">Manage two-step sign-in</Link></Button>
        </Card>
        {!isCompanyAdmin && (
          <p className="mb-4 text-sm text-muted-foreground">You can view these settings. Only a company administrator can change them.</p>
        )}
        <Tabs defaultValue={["nrs", ...(canUseAccounting ? ["accounting"] : [])].find((tab) => tab === searchParams.get("tab")) ?? "company"} className="space-y-4">
          <TabsList>
            <TabsTrigger value="company">Company</TabsTrigger>
            <TabsTrigger value="nrs">NRS Integration</TabsTrigger>
            {canUseAccounting && <TabsTrigger value="accounting">Accounting</TabsTrigger>}
          </TabsList>

          <TabsContent value="company">
            {isLoading ? loading : (
              <Card className="p-6 shadow-elegant-sm">
                <form onSubmit={handleSave}>
                  <fieldset disabled={!isCompanyAdmin} className="min-w-0 space-y-6">
                    <Group title="Business" note="Used on your invoices and when they are sent to NRS.">
                      {text("name", "Business name")}
                      {text("legal_name", "Legal name", "As registered with CAC")}
                      {text("tin", "TIN")}
                      {text("rc_number", "RC number", "Optional")}
                      {text("vat_number", "VAT number", "Optional")}
                      {text("industry", "Industry")}
                      {text("industry_code", "Industry code", "Optional")}
                    </Group>
                    <Group title="Contact">
                      {text("email", "Email", "billing@company.com", "email")}
                      {text("phone", "Phone", "+2348012345678")}
                    </Group>
                    <Group title="Address">
                      {text("address_line1", "Street address")}
                      {text("address_line2", "Building or floor", "Optional")}
                      {text("city", "City")}
                      <NrsPlaceFields state={form.state} lga={form.lga} country={form.country_code}
                        labelClassName="text-xs font-medium text-muted-foreground"
                        onChange={(place) => setForm((prev) => ({ ...prev, ...place }))} />
                      {text("postcode", "Postcode")}
                      <div className="space-y-1.5">
                        <Label htmlFor="company-country_code" className="text-xs font-medium text-muted-foreground">Country (two letters, NG for Nigeria)</Label>
                        <Input id="company-country_code" value={form.country_code} maxLength={2}
                          onChange={(event) => setForm((prev) => ({ ...prev, country_code: event.target.value.toUpperCase() }))} />
                      </div>
                    </Group>
                  </fieldset>
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                    <p className="text-xs text-muted-foreground">
                      {company && `${company.plan ? `${company.plan} plan · ` : ""}Created ${new Date(company.created_at).toLocaleDateString()}`}
                    </p>
                    {isCompanyAdmin && (
                      <div className="flex gap-2">
                        <Button type="button" variant="outline" onClick={() => setForm(formFrom(company))}>Undo changes</Button>
                        <Button type="submit" disabled={update.isPending}>
                          {update.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                          Save changes
                        </Button>
                      </div>
                    )}
                  </div>
                </form>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="nrs">
            {isLoading ? loading : company && company.id === companyId && (
              <NrsConnectionSettings key={company.id} company={company} isAdmin={isCompanyAdmin} />
            )}
          </TabsContent>

          {canUseAccounting && (
            <TabsContent value="accounting">
              <AccountingSwitchCard key={companyId} canChange={roles.includes("company_admin")} />
            </TabsContent>
          )}
        </Tabs>
      </div>
    </div>
  );
}

function Group({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="text-base font-semibold">{title}</h3>
      {note && <p className="mt-1 text-sm text-muted-foreground">{note}</p>}
      <div className="mt-4 grid gap-4 md:grid-cols-2">{children}</div>
    </section>
  );
}
