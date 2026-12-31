import type { ReactNode } from "react";
import { FileText, Handshake, Mail, MapPin, Pencil, Phone, Plus, ReceiptText, UserRound } from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
import { BLUE_PANEL, CARD, EmptyState, IconTile, PageLoading } from "@/components/accounting/AccountingLook";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { CountUp } from "@/components/home/CountUp";
import { ReadyCard } from "@/components/nrs/Readiness";
import { ProTag } from "@/components/plan/ProTag";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { InvoicePaymentPill, InvoiceStagePill } from "@/components/shared/StatePill";
import { Button } from "@/components/ui/button";
import { useCustomer, useInvoices } from "@/hooks/useCompanyData";
import { usePlan } from "@/hooks/usePlan";
import { customerMoney } from "@/lib/customerMoney";
import { customerPath } from "@/lib/customerPath";
import { formatCurrency, formatDate } from "@/lib/format";
import { paymentGroup } from "@/lib/invoiceState";
import { stillToPay } from "@/lib/homeFigures";
import { customerChecks } from "@/lib/nrs/readiness";
import { cn } from "@/lib/utils";

const naira = (value: number) => formatCurrency(value, "NGN", 0);

/** A customer for invoicing: their details, their invoices and what they owe. Companies on Pro use the sales account instead. */
export default function CustomerDetails() {
  const { id } = useParams();
  const { pro } = usePlan();
  const customer = useCustomer(id);
  const invoices = useInvoices();
  if (pro && id) return <Navigate to={customerPath(id, true)} replace />;
  if (!customer.data || !invoices.data) {
    const failed = customer.isError || invoices.isError;
    return (
      <div><PageHeader title="Customer" /><div className="p-4 md:p-6"><div className={CARD}>
        {failed ? <LoadError subject="this customer" onRetry={() => { void customer.refetch(); void invoices.refetch(); }} retrying={customer.isFetching || invoices.isFetching} />
          : customer.isLoading || invoices.isLoading ? <PageLoading />
          : <EmptyState icon={UserRound} title="This customer isn’t here"><p>They may have been deleted.</p><Button asChild size="sm" variant="outline"><Link to="/app/customers">Back to customers</Link></Button></EmptyState>}
      </div></div></div>
    );
  }

  const person = customer.data;
  const today = new Date();
  const theirs = invoices.data.filter((invoice) => invoice.customer_id === person.id);
  const owes = customerMoney(theirs, today).get(person.id);
  const late = theirs.filter((invoice) => paymentGroup(invoice, today) === "overdue" && (invoice.currency || "NGN").toUpperCase() === "NGN").reduce((sum, invoice) => sum + stillToPay(invoice), 0);
  const place = [person.address_line1, person.city, person.state !== person.city && person.state].filter(Boolean).join(", ");
  const facts: { icon: typeof Mail; label: string; value: ReactNode }[] = [
    { icon: ReceiptText, label: "TIN", value: person.tin },
    { icon: Mail, label: "Email", value: person.email && <a href={`mailto:${person.email}`} className="text-primary hover:underline">{person.email}</a> },
    { icon: Phone, label: "Phone", value: person.phone && <a href={`tel:${person.phone}`} className="text-primary hover:underline">{person.phone}</a> },
    { icon: MapPin, label: "Address", value: place },
  ];

  return (
    <div>
      <PageHeader title={person.name} breadcrumbs={[{ label: "Customers", href: "/app/customers" }, { label: person.name }]} actions={<>
        <Button asChild size="sm" variant="outline" className="gap-1.5"><Link to={`/app/customers/${person.id}/edit`}><Pencil className="h-4 w-4" />Edit</Link></Button>
        <Button asChild size="sm" className="gap-1.5"><Link to="/app/invoices/new"><Plus className="h-4 w-4" />New invoice</Link></Button>
      </>} />
      <div className="grid gap-4 p-4 md:p-6 xl:grid-cols-[20rem_minmax(0,1fr)] xl:items-start">
        <aside className="space-y-4">
          <section className={cn(CARD, "p-5")} aria-label="Details">
            <div className="flex items-center gap-3"><CrmAvatar name={person.name} className="h-11 w-11 text-sm" /><h2 className="min-w-0 break-words font-semibold">{person.name}</h2></div>
            <dl className="mt-4 space-y-3 text-sm">{facts.map(({ icon: Icon, label, value }) => (
              <div key={label} className="flex gap-3"><Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><div className="min-w-0"><dt className="text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value || "Not added"}</dd></div></div>
            ))}</dl>
          </section>
          <ReadyCard rows={customerChecks(person)} note={(ready) => ready ? "Invoices to this customer can be sent to NRS." : "Fill these in before you send this customer an invoice."} />
        </aside>
        <div className="min-w-0 space-y-4">
          <section className={cn(BLUE_PANEL, "flex flex-wrap items-end gap-x-12 gap-y-4")} aria-label="What they owe">
            <div><p className="text-white/85">Owes you</p><CountUp value={owes?.owed ?? 0} format={naira} className="block text-3xl font-bold tabular-nums" /></div>
            <div><p className="text-sm text-white/85">Overdue</p><p className="text-lg font-semibold tabular-nums">{naira(late)}</p></div>
            <div><p className="text-sm text-white/85">Invoices</p><p className="text-lg font-semibold tabular-nums">{theirs.length}</p></div>
            {owes?.otherCurrency && <p className="basis-full text-sm text-white/85">Invoices in other currencies are not in this total.</p>}
          </section>
          <section className={cn(CARD, "overflow-hidden")} aria-labelledby="customer-invoices">
            <h2 id="customer-invoices" className="border-b border-border px-5 py-4 font-semibold">Invoices</h2>
            {theirs.length === 0 ? <EmptyState icon={FileText} title="No invoices yet"><p>Invoices you make for this customer are listed here.</p></EmptyState> : (
              <ul className="divide-y divide-border">{theirs.map((invoice) => (
                <li key={invoice.id}><Link to={`/app/invoices/${invoice.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-sm transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <span className="min-w-36 flex-1"><span className="block font-semibold">{invoice.number}</span><span className="block text-muted-foreground">{formatDate(invoice.issue_date)}</span></span>
                  <InvoiceStagePill invoice={invoice} /><InvoicePaymentPill invoice={invoice} />
                  <span className="ml-auto font-semibold tabular-nums">{formatCurrency(invoice.total, invoice.currency, 0)}</span>
                </Link></li>
              ))}</ul>
            )}
          </section>
          <Link to="/app/crm/accounts" className={cn(CARD, "flex items-center gap-4 p-5 transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>
            <IconTile icon={Handshake} hue="violet" large />
            <span className="min-w-0 text-sm"><span className="flex items-center gap-2 font-semibold">Deals, calls and notes<ProTag /></span><span className="block text-muted-foreground">Keep everything about this customer on one page.</span></span>
          </Link>
        </div>
      </div>
    </div>
  );
}
