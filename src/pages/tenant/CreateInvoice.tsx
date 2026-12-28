import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ArrowLeft, ChevronDown, CircleAlert, Eye, Loader2, Pencil, Plus, Save, UserPlus } from "lucide-react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { CustomerSheet } from "@/components/customers/CustomerSheet";
import { CountUp } from "@/components/home/CountUp";
import { InvoicePreview } from "@/components/invoices/InvoicePreview";
import { InvoiceLineRow } from "@/components/invoices/InvoiceLineRow";
import { SearchAdd } from "@/components/invoices/SearchAdd";
import { InvoiceRejectionNotice } from "@/components/nrs/InvoiceRejectionNotice";
import { NrsCodePicker } from "@/components/nrs/NrsCodePicker";
import { CheckList, NrsLogo, ReadyPill } from "@/components/nrs/Readiness";
import { FormField, FormSection } from "@/components/shared/FormParts";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/contexts/AuthContext";
import { useCreateInvoice, useCurrentCompany, useCustomers, useInvoice, useInvoices, useProducts, useUpdateInvoice, type DBCustomer } from "@/hooks/useCompanyData";
import { useNrsMasterData } from "@/hooks/useNrsMasterData";
import { formatCurrency, formatDate } from "@/lib/format";
import { lineFromProduct, oneOffLine, type LineDraft } from "@/lib/invoiceDraft";
import { invoiceDocument } from "@/lib/invoiceDocument";
import { invoiceLineAmounts } from "@/lib/invoiceLineAmounts";
import { nextInvoiceNumber } from "@/lib/invoiceNumber";
import { TRANSACTION_TYPE_OPTIONS, UNIT_CODE_OPTIONS, transactionTypeFor, unitsForPicking } from "@/lib/nrs/codes";
import { invoiceTypeDisplayLabel, paymentMeansDisplayLabel } from "@/lib/nrs/displayLabels";
import { NRS_INVOICE_TYPE_CODES, canBeOriginalInvoice, needsOriginalInvoice } from "@/lib/nrs/invoiceTypeCode";
import type { NrsInvoicePaymentStatus } from "@/lib/nrs/paymentStatus";
import { customerGap, invoiceProblems, isConsumer, needsNrsCode, productGap } from "@/lib/nrs/readiness";
import { cn } from "@/lib/utils";

const dayText = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const daysFromNow = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return dayText(date); };

const PANEL_ACTION = "flex-1 gap-2 px-3 text-white hover:bg-white/10 hover:text-white";
const supportedInvoiceTypeCodes: ReadonlySet<string> = new Set(NRS_INVOICE_TYPE_CODES);
const MAIN_TYPES = [{ code: "381", label: "Sales invoice" }, { code: "380", label: "Credit note" }, { code: "384", label: "Debit note" }];
const BANK_TRANSFER = "30";
/** Shown first; the other NRS choices follow. */
const USUAL_PAYMENTS = [BANK_TRANSFER, "10", "48", "20"];
const CUSTOMER_TYPES: Record<string, string> = { business: "Business", government: "Government", individual: "Individual", foreign: "Foreign" };
const customerFacts = (customer: DBCustomer) => [CUSTOMER_TYPES[customer.buyer_type ?? "business"], customer.tin ? `TIN ${customer.tin}` : customer.rc_number, customer.city].filter(Boolean).join(" · ");
const LINK = "inline-flex items-center gap-1.5 rounded text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export default function CreateInvoice({ mode = "create" }: { mode?: "create" | "edit" }) {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const duplicateId = searchParams.get("duplicate") ?? undefined;
  const isEditing = mode === "edit";
  const sourceId = isEditing ? id : duplicateId;

  let roles: string[] = [];
  let isSuperAdmin = false;
  try {
    const auth = useAuth();
    roles = (auth.roles as string[]) ?? [];
    isSuperAdmin = auth.isSuperAdmin ?? false;
  } catch {
    // Graceful fallback when rendered without AuthProvider in standalone component tests
  }
  const isStaff = roles.includes("staff_user") && !roles.includes("company_admin") && !roles.includes("finance_officer") && !isSuperAdmin;

  const { data: sourceInvoice, isLoading: loadingSource } = useInvoice(sourceId);
  const { data: customers = [], isLoading: loadingCustomers } = useCustomers();
  const { data: products = [] } = useProducts();
  const { data: existingInvoices } = useInvoices();
  const { data: company, refetch: refetchCompany } = useCurrentCompany();
  const createMut = useCreateInvoice();
  const updateMut = useUpdateInvoice();

  const [customerId, setCustomerId] = useState(isEditing ? "" : searchParams.get("customer") ?? "");
  const [choosingCustomer, setChoosingCustomer] = useState(false);
  // Shown until the refreshed list arrives with it.
  const [justSaved, setJustSaved] = useState<DBCustomer | null>(null);
  const [sheet, setSheet] = useState<{ customer: DBCustomer | null; name?: string } | null>(null);
  const [number, setNumber] = useState("");
  const [issueDate, setIssueDate] = useState(() => daysFromNow(0));
  const [dueDate, setDueDate] = useState(() => daysFromNow(30));
  const [poRef, setPoRef] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([]);
  const itemSearch = useRef<HTMLInputElement>(null);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const [triedToSave, setTriedToSave] = useState(false);
  const [invoiceType, setInvoiceType] = useState("381");
  // Null follows the customer. Set only when someone chose it, or it was saved that way.
  const [chosenSaleType, setChosenSaleType] = useState<string | null>(null);
  const [originalInvoiceId, setOriginalInvoiceId] = useState("");
  const [supplyDate, setSupplyDate] = useState("");
  const [paymentMeansCode, setPaymentMeansCode] = useState("");
  const [nrsPaymentStatus, setNrsPaymentStatus] = useState<NrsInvoicePaymentStatus>("PENDING");
  const [currency, setCurrency] = useState("NGN");
  const [showPreview, setShowPreview] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [initialized, setInitialized] = useState(false);

  const { data: currenciesRaw } = useNrsMasterData("currencies");
  const { data: paymentMeansRaw } = useNrsMasterData("payment-means");
  const { data: invoiceTypesRaw } = useNrsMasterData("invoice-types");
  const goods = useNrsMasterData("hs-codes");
  const services = useNrsMasterData("services-codes");
  const { data: unitCodesRaw } = useNrsMasterData("unit-codes");

  const units = useMemo(() => unitsForPicking(unitCodesRaw?.length ? unitCodesRaw : UNIT_CODE_OPTIONS), [unitCodesRaw]);
  const currencies = currenciesRaw?.length ? currenciesRaw : [{ code: "NGN", label: "Nigerian Naira" }];
  const paymentMeans = useMemo(() => {
    const place = (code: string) => (USUAL_PAYMENTS.indexOf(code) + 1) || USUAL_PAYMENTS.length + 1;
    return [...(paymentMeansRaw ?? [])].sort((a, b) => place(a.code) - place(b.code));
  }, [paymentMeansRaw]);
  const invoiceTypes = (invoiceTypesRaw ?? []).filter((option) => supportedInvoiceTypeCodes.has(option.code));

  // Populate from source invoice (for Edit or Duplicate)
  useEffect(() => {
    if (!sourceInvoice || initialized) return;
    setCustomerId(sourceInvoice.customer_id ?? "");
    if (isEditing) {
      setNumber(sourceInvoice.number);
      setIssueDate(sourceInvoice.issue_date);
      setDueDate(sourceInvoice.due_date);
      setOriginalInvoiceId(sourceInvoice.original_invoice_id ?? "");
      // A copy starts unpaid; an edit keeps what was saved.
      setNrsPaymentStatus(sourceInvoice.nrs_payment_status ?? "PENDING");
    }
    setPoRef(sourceInvoice.po_reference ?? "");
    setNotes(sourceInvoice.notes ?? "");
    setInvoiceType(sourceInvoice.invoice_type ?? "381");
    setChosenSaleType(sourceInvoice.transaction_type ?? null);
    setSupplyDate(sourceInvoice.supply_date ?? "");
    setPaymentMeansCode(sourceInvoice.payment_means_code ?? "");
    setCurrency(sourceInvoice.currency ?? "NGN");
    setLines((sourceInvoice.lines ?? []).map((line) => ({
      id: isEditing ? line.id : crypto.randomUUID(),
      product_id: line.product_id,
      description: line.description,
      qty: Number(line.qty),
      unit_price: Number(line.unit_price),
      tax_rate: Number(line.tax_rate),
      unit_code: line.unit_code ?? "EA",
      tax_category: line.tax_category ?? "S",
      discount_amount: Number(line.discount_amount ?? 0),
      item_type: line.item_type === "service" ? "service" : "goods",
      item_classification_code: line.item_classification_code ?? null,
      hsn_code: line.hsn_code ?? null,
      product_category: line.product_category ?? null,
      isic_code: line.isic_code ?? null,
      service_category: line.service_category ?? null,
    })));
    // Never hide something unusual that is already on the invoice.
    setMoreOpen(Boolean(sourceInvoice.supply_date || sourceInvoice.po_reference || (sourceInvoice.currency ?? "NGN") !== "NGN")
      || !MAIN_TYPES.some((type) => type.code === (sourceInvoice.invoice_type ?? "381")));
    setInitialized(true);
  }, [sourceInvoice, isEditing, initialized]);

  useEffect(() => {
    if (!paymentMeansCode && paymentMeans.length > 0) setPaymentMeansCode(paymentMeans[0].code);
  }, [paymentMeans, paymentMeansCode]);

  // Wait for the list, or the first number of the year would be offered again.
  useEffect(() => {
    if (isEditing || number || !existingInvoices) return;
    setNumber(nextInvoiceNumber(existingInvoices.map((invoice) => invoice.number), new Date().getFullYear()));
  }, [existingInvoices, number, isEditing]);

  const selectedCustomer = customers.find((customer) => customer.id === customerId) ?? (justSaved?.id === customerId ? justSaved : undefined);
  const saleType = chosenSaleType ?? transactionTypeFor(selectedCustomer?.buyer_type);

  const chooseCustomer = (nextId: string) => {
    if (nextId !== customerId) {
      setCustomerId(nextId);
      setChosenSaleType(null);
      setOriginalInvoiceId("");
    }
    setChoosingCustomer(false);
  };

  const needsOriginal = needsOriginalInvoice(invoiceType);
  const originals = useMemo(
    () => (existingInvoices ?? []).filter((invoice) => invoice.customer_id === customerId && invoice.id !== id && canBeOriginalInvoice(invoice)),
    [existingInvoices, customerId, id],
  );
  const originalOptions = originals.map((invoice) => ({
    code: invoice.id,
    label: `${invoice.number} · ${formatDate(invoice.issue_date)} · ${formatCurrency(invoice.total, invoice.currency ?? "NGN")}`,
  }));
  const original = originals.find((invoice) => invoice.id === originalInvoiceId) ?? null;

  const subtotal = lines.reduce((sum, line) => sum + invoiceLineAmounts(line).net, 0);
  const tax = lines.reduce((sum, line) => sum + invoiceLineAmounts(line).tax, 0);
  const money = (value: number) => formatCurrency(value.toFixed(2), currency, 2);

  const problems = invoiceProblems({
    invoice: {
      id, company_id: company?.id ?? original?.company_id, number, invoice_type: invoiceType, transaction_type: saleType,
      issue_date: issueDate, due_date: dueDate, supply_date: supplyDate, currency, customer_name: selectedCustomer?.name,
    },
    lines: lines.map((line) => ({ ...line })),
    company: company ?? null,
    customer: selectedCustomer ?? null,
    original,
  }, Boolean(company));
  const companyWrong = problems.company.length > 0;

  // Company details open in another tab, so look again when the person comes back.
  useEffect(() => {
    if (!companyWrong) return;
    const lookAgain = () => void refetchCompany();
    window.addEventListener("focus", lookAgain);
    return () => window.removeEventListener("focus", lookAgain);
  }, [companyWrong, refetchCompany]);

  const updateLine = (lineId: string, patch: Partial<LineDraft>) =>
    setLines((current) => current.map((line) => (line.id === lineId ? { ...line, ...patch } : line)));

  const addLine = (line: LineDraft) => {
    setLines((current) => [...current, line]);
    if (needsNrsCode({ ...line })) setOpenLine(line.id);
  };

  const handleSubmit = async (asDraft: boolean) => {
    setTriedToSave(true);
    if (!selectedCustomer) return void toast.error("Choose a customer first.");
    if (!lines.length) return void toast.error("Add at least one item.");
    const unfinished = lines.find((line) => !line.description.trim() || !(line.qty > 0));
    if (unfinished) {
      if (!unfinished.description.trim()) setOpenLine(unfinished.id);
      return void toast.error("Every item needs a description and a quantity above zero.");
    }
    const uncoded = lines.find((line) => needsNrsCode({ ...line }));
    if (uncoded) {
      setOpenLine(uncoded.id);
      return void toast.error(`Choose what NRS calls "${uncoded.description}".`);
    }
    if (!number.trim()) { setMoreOpen(true); return void toast.error("Enter an invoice number."); }
    if (!issueDate || !dueDate) return void toast.error("Enter the invoice date and when payment is due.");

    const record = {
      number: number.trim(),
      customer_id: selectedCustomer.id,
      customer_name: selectedCustomer.name,
      issue_date: issueDate,
      due_date: dueDate,
      notes: notes || undefined,
      po_reference: poRef || undefined,
      invoice_type: invoiceType,
      transaction_type: saleType,
      supply_date: supplyDate || null,
      payment_means_code: paymentMeansCode,
      nrs_payment_status: nrsPaymentStatus,
      currency,
      original_invoice_id: needsOriginal ? originalInvoiceId || null : null,
      lines: lines.map(({ id: _id, ...line }) => line),
    };
    try {
      if (isEditing && id) {
        await updateMut.mutateAsync({ id, ...record });
        toast.success("Invoice updated");
        navigate(`/app/invoices/${id}`);
      } else {
        const invoice = await createMut.mutateAsync(record);
        toast.success(asDraft ? "Draft saved" : "Invoice created");
        navigate(asDraft ? "/app/invoices" : `/app/invoices/${invoice.id}`);
      }
    } catch (error) {
      const message = (error as { message?: string })?.message ?? "";
      const taken = message.includes("company_id_number");
      if (taken) setMoreOpen(true);
      toast.error("The invoice wasn't saved", { description: taken ? `The number ${record.number} is already used. Enter another one.` : message || undefined });
    }
  };

  if (isEditing && loadingSource) {
    return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  }

  const sent = isEditing && sourceInvoice && ["Submitted", "Validated", "Signed", "Confirmed", "Rejected"].includes(sourceInvoice.status);
  const staffOnly = isEditing && sourceInvoice && isStaff && sourceInvoice.status !== "Draft";
  if (sourceInvoice && (sent || staffOnly)) {
    return (
      <div>
        <PageHeader title={`Edit ${sourceInvoice.number}`} breadcrumbs={[{ label: "Invoices", href: "/app/invoices" }, { label: sourceInvoice.number, href: `/app/invoices/${sourceInvoice.id}` }, { label: "Edit" }]} />
        <div className="p-6">
          <Card className="max-w-xl space-y-4 p-6">
            <h2 className="flex items-center gap-3 text-lg font-semibold"><AlertCircle className="h-6 w-6 text-destructive" />This invoice can't be edited</h2>
            <p className="text-sm text-muted-foreground">
              {!sent ? "You can edit drafts only. Ask a finance officer or an admin to change this one."
                : sourceInvoice.status === "Rejected" ? "NRS rejected it. Open the invoice and choose Fix and resend to correct it."
                  : "It has been sent to NRS, so it is now a record. To correct it, make a credit note or a debit note."}
            </p>
            <Button asChild variant="outline" size="sm"><Link to={`/app/invoices/${sourceInvoice.id}`}><ArrowLeft className="mr-2 h-4 w-4" />Return to invoice</Link></Button>
          </Card>
        </div>
      </div>
    );
  }

  const saving = createMut.isPending || updateMut.isPending;
  const isCredit = invoiceType === "380" || invoiceType === "393";
  const typeLabel = MAIN_TYPES.find((type) => type.code === invoiceType)?.label;
  const gap = selectedCustomer ? customerGap(selectedCustomer) : null;

  const checks = [
    { label: "Customer details", ok: !problems.customer.length },
    { label: "Items and VAT", ok: !problems.items.length },
    { label: "Dates and document", ok: !problems.details.length },
    ...(company ? [{ label: "Your company details", ok: !companyWrong }] : []),
  ];
  const left = checks.filter((check) => !check.ok).length;
  const fixes: Partial<Record<keyof typeof problems, ReactNode>> = {
    customer: selectedCustomer && <button type="button" className={LINK} onClick={() => setSheet({ customer: selectedCustomer })}><Pencil className="h-3.5 w-3.5" />Correct customer</button>,
    company: <Link to="/app/settings" target="_blank" rel="noopener" className={LINK}><Pencil className="h-3.5 w-3.5" />Open Settings in a new tab</Link>,
  };
  // Nothing has been typed yet on a fresh invoice, so only the short list shows until there is something to correct.
  const notices = (["company", "customer", "items", "details"] as const)
    .filter((area) => problems[area].length && (area === "company" || (area === "customer" ? Boolean(selectedCustomer) : area === "items" ? lines.length > 0 : true)))
    .map((area) => ({ area, messages: problems[area], fix: fixes[area] }));

  const productRows = products.filter((product) => product.active !== false).map((product) => ({
    id: product.id, title: product.name, words: [product.sku, product.category],
    detail: [product.item_type === "service" ? "Service" : "Goods", product.sku, productGap(product) && "NRS details missing"].filter(Boolean).join(" · "),
    end: <span className="shrink-0 text-sm font-semibold tabular-nums">{formatCurrency(Number(product.price), currency, 2)}</span>,
  }));
  const customerRows = customers.filter((customer) => customer.status !== "Disabled").map((customer) => ({
    id: customer.id, title: customer.name, detail: customerFacts(customer), words: [customer.tin, customer.rc_number, customer.city, customer.email], end: <ReadyPill gap={customerGap(customer)} />,
  }));
  const paper = invoiceDocument({
    invoice: {
      number, customer_name: selectedCustomer?.name ?? "", invoice_type: invoiceType, issue_date: issueDate, due_date: dueDate, status: "Draft", currency,
      subtotal: subtotal.toFixed(2), tax: tax.toFixed(2), total: (subtotal + tax).toFixed(2), notes, po_reference: poRef, payment_means_code: paymentMeansCode, lines,
    },
    company, customer: selectedCustomer, original: needsOriginal ? original : null, invoiceTypes: invoiceTypesRaw, paymentMeans: paymentMeansRaw, units: unitsForPicking(unitCodesRaw?.length ? unitCodesRaw : UNIT_CODE_OPTIONS),
  });
  const cancelTo = isEditing && id ? `/app/invoices/${id}` : "/app/invoices";
  const dateBox = (value: string, onChange: (value: string) => void) => (fieldId: string) => <Input id={fieldId} type="date" value={value} onChange={(event) => onChange(event.target.value)} className="h-11 bg-card" />;

  return (
    <div>
      <PageHeader
        title={isEditing ? `Edit invoice ${number}` : "New invoice"}
        description={!isEditing && duplicateId && sourceInvoice ? `Copied from ${sourceInvoice.number}. Check it, then save it as a new invoice.` : "Choose the customer, add what you sold, then check the total."}
        breadcrumbs={isEditing ? [{ label: "Invoices", href: "/app/invoices" }, { label: number || "Invoice", href: `/app/invoices/${id}` }, { label: "Edit" }] : [{ label: "Invoices", href: "/app/invoices" }, { label: "New" }]}
        actions={<Button variant="outline" size="sm" asChild><Link to={cancelTo}>Cancel</Link></Button>}
      />

      <div className="grid items-start gap-5 p-4 md:px-8 md:py-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          {isEditing && sourceInvoice && <InvoiceRejectionNotice invoice={sourceInvoice} customerId={sourceInvoice.customer_id} />}

          <FormSection title="Who is it for?" action={
            <div role="group" aria-label="Type of document" className="flex max-w-full overflow-x-auto rounded-lg bg-muted p-1 text-sm font-medium">
              {MAIN_TYPES.map((type) => (
                <button key={type.code} type="button" aria-pressed={invoiceType === type.code} onClick={() => setInvoiceType(type.code)}
                  className={cn("shrink-0 rounded-md px-2.5 py-1.5 sm:px-3 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", invoiceType === type.code ? "bg-card text-foreground shadow-elegant-sm" : "text-muted-foreground hover:text-foreground")}>{type.label}</button>
              ))}
            </div>
          }>
            {selectedCustomer && !choosingCustomer ? (
              <div className="panel-in flex flex-wrap items-center gap-4 rounded-xl border border-border p-4">
                <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent font-semibold text-accent-foreground">{selectedCustomer.name.split(/\s+/).slice(0, 2).map((word) => word.charAt(0).toUpperCase()).join("")}</span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold"><span className="break-words">{selectedCustomer.name}</span><ReadyPill gap={gap} /></p>
                  <p className="text-sm text-muted-foreground">{customerFacts(selectedCustomer)}</p>
                </div>
                <div className="flex w-full gap-2 sm:w-auto">
                  {gap && <Button type="button" size="sm" onClick={() => setSheet({ customer: selectedCustomer })}>Add details</Button>}
                  <Button type="button" variant="outline" size="sm" onClick={() => setChoosingCustomer(true)}>Change</Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1">
                  <SearchAdd label="Find a customer" placeholder="Find a customer by name, TIN or city" rows={customerRows} onPick={chooseCustomer} autoFocus={choosingCustomer}
                    empty={loadingCustomers ? "Loading customers…" : customers.length ? "No customer matches." : "You have no customers yet."}
                    create={{ text: (typed) => `Add "${typed}" as a new customer`, onCreate: (name) => setSheet({ customer: null, name }) }} />
                  {choosingCustomer && selectedCustomer && <button type="button" className={cn(LINK, "mt-2")} onClick={() => setChoosingCustomer(false)}>Keep {selectedCustomer.name}</button>}
                  {triedToSave && !selectedCustomer && <p role="alert" className="mt-2 text-sm font-medium text-destructive">Choose a customer first.</p>}
                </div>
                <Button type="button" variant="outline" className="h-12 gap-2" onClick={() => setSheet({ customer: null })}><UserPlus className="h-4 w-4" />New customer</Button>
              </div>
            )}

            {needsOriginal && (
              <div className="panel-in mt-5 space-y-1.5">
                <p className="text-sm font-medium">Which invoice does it correct?</p>
                <NrsCodePicker label="Which invoice does it correct?" value={originalInvoiceId} options={originalOptions} showCode={false}
                  text={originalOptions.find((option) => option.code === originalInvoiceId)?.label} disabled={originalOptions.length === 0} className="h-11 bg-card"
                  placeholder={!selectedCustomer ? "Choose the customer first" : originalOptions.length ? "Choose the signed invoice" : "This customer has no signed invoice"}
                  onSelect={(option) => setOriginalInvoiceId(option.code)} />
                <p className="text-sm text-muted-foreground">{isCredit ? "A credit note reduces what the customer owes." : "A debit note adds to what the customer owes."} NRS needs to know which signed invoice it belongs to.</p>
              </div>
            )}

            <div className="mt-5 grid gap-5 sm:grid-cols-3">
              <FormField label="Invoice date">{dateBox(issueDate, setIssueDate)}</FormField>
              <FormField label="Payment due">{dateBox(dueDate, setDueDate)}</FormField>
              <FormField label="How they will pay">
                {(fieldId) => (
                  <Select value={paymentMeansCode} onValueChange={setPaymentMeansCode}>
                    <SelectTrigger id={fieldId} className="h-11 bg-card"><SelectValue placeholder="Choose one" /></SelectTrigger>
                    <SelectContent>{paymentMeans.map((option) => <SelectItem key={option.code} value={option.code}>{option.code === BANK_TRANSFER ? "Bank transfer" : paymentMeansDisplayLabel(option)}</SelectItem>)}</SelectContent>
                  </Select>
                )}
              </FormField>
            </div>
          </FormSection>

          <FormSection title="What did you sell?" action={<Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => itemSearch.current?.focus()}><Plus className="h-4 w-4" />Add item</Button>}>
            {lines.length > 0 && (
              <div className="[container-type:inline-size]">
                <div aria-hidden className="hidden grid-cols-[minmax(0,1fr)_6rem_9rem_6rem_8.5rem_2.5rem] gap-3 pb-2 text-sm font-medium text-muted-foreground wide:grid">
                  <span>Item</span><span>Quantity</span><span>Price before VAT</span><span>VAT</span><span className="text-right">Amount</span><span />
                </div>
                <ul aria-label="Items on this invoice" className="mb-3">
                  {lines.map((line) => (
                    <InvoiceLineRow key={line.id} line={line} product={products.find((product) => product.id === line.product_id)} currency={currency}
                      goods={goods.data ?? []} services={services.data ?? []} units={units} listsLoading={Boolean(line.item_type === "service" ? services.isLoading : goods.isLoading)}
                      showProblems={triedToSave} open={openLine === line.id} onOpenChange={(open) => setOpenLine(open ? line.id : null)}
                      onChange={(patch) => updateLine(line.id, patch)} onRemove={() => setLines((current) => current.filter((row) => row.id !== line.id))} />
                  ))}
                </ul>
              </div>
            )}
            <SearchAdd inputRef={itemSearch} label="Add a product or service" placeholder="Type a product or service to add it" rows={productRows}
              onPick={(productId) => { const product = products.find((row) => row.id === productId); if (product) addLine(lineFromProduct(product)); }}
              empty={products.length ? "Nothing matches." : "Type what you sold to add it."}
              create={{ text: (typed) => `Add "${typed}" for this invoice only`, onCreate: (typed) => addLine(oneOffLine(typed)) }} />
            {triedToSave && !lines.length && <p role="alert" className="mt-2 text-sm font-medium text-destructive">Add at least one item.</p>}
          </FormSection>

          <FormSection title="Note to your customer" note="Optional. It prints on the invoice.">
            <Textarea aria-label="Note to your customer" value={notes} onChange={(event) => setNotes(event.target.value)} rows={3} placeholder="Thank you for your business." className="resize-none bg-card" />
            <button type="button" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)} className={cn(LINK, "mt-4 text-left")}>
              <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 transition-transform", moreOpen && "rotate-180")} />{moreOpen ? "Fewer options" : "More options: invoice number, currency, supply date, PO reference, other document types"}
            </button>
            {moreOpen && (
              <div className="panel-in mt-4 grid gap-5 sm:grid-cols-2">
                <FormField label="Invoice number" hint={isEditing ? undefined : "We number them for you. Change it if you need to."}>{(fieldId) => <Input id={fieldId} value={number} onChange={(event) => setNumber(event.target.value)} className="h-11 bg-card" />}</FormField>
                <FormField label="Currency">
                  {(fieldId) => <Select value={currency} onValueChange={setCurrency}><SelectTrigger id={fieldId} className="h-11 bg-card"><SelectValue /></SelectTrigger><SelectContent>{currencies.map((option) => <SelectItem key={option.code} value={option.code}>{option.label}</SelectItem>)}</SelectContent></Select>}
                </FormField>
                <FormField label="Supply date" optional hint="When you delivered, if not on the invoice date.">{dateBox(supplyDate, setSupplyDate)}</FormField>
                <FormField label="PO reference" optional hint="Your customer's order number.">{(fieldId) => <Input id={fieldId} value={poRef} onChange={(event) => setPoRef(event.target.value)} className="h-11 bg-card" />}</FormField>
                <FormField label="Document type">
                  {(fieldId) => (
                    <Select value={invoiceType} onValueChange={setInvoiceType}>
                      <SelectTrigger id={fieldId} className="h-11 bg-card"><SelectValue /></SelectTrigger>
                      <SelectContent>{invoiceTypes.map((option) => <SelectItem key={option.code} value={option.code}>{option.code === "381" ? "Sales invoice" : invoiceTypeDisplayLabel(option)}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                </FormField>
                <FormField label="Kind of sale" hint="We work this out from the customer.">
                  {(fieldId) => (
                    <Select value={saleType} onValueChange={setChosenSaleType}>
                      <SelectTrigger id={fieldId} className="h-11 bg-card"><SelectValue /></SelectTrigger>
                      <SelectContent>{TRANSACTION_TYPE_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                </FormField>
              </div>
            )}
          </FormSection>
        </div>

        <div className="space-y-5 xl:sticky xl:top-4">
          <Card className="panel-in border-0 bg-gradient-brand p-6 text-white shadow-elegant-lg">
            <p className="break-words text-sm text-white/90">{!selectedCustomer ? "Total so far" : isCredit ? `Credit to ${selectedCustomer.name}` : `${selectedCustomer.name} pays`}</p>
            <p className="mt-1 break-words text-3xl font-semibold tracking-tight"><CountUp value={subtotal + tax} format={money} /></p>
            <p className="text-sm text-white/90">{[number, !isCredit && dueDate && `due ${formatDate(dueDate)}`].filter(Boolean).join(" · ")}</p>
            <dl className="mt-5 space-y-2 border-t border-white/25 pt-4 text-sm">
              <div className="flex justify-between gap-3"><dt>{lines.length} {lines.length === 1 ? "item" : "items"}</dt><dd className="tabular-nums">{money(subtotal)}</dd></div>
              <div className="flex justify-between gap-3"><dt>VAT</dt><dd className="tabular-nums">{money(tax)}</dd></div>
            </dl>
            <Button type="button" disabled={saving} onClick={() => handleSubmit(false)} className="mt-5 h-11 w-full gap-2 bg-white text-primary hover:bg-white/90">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}{isEditing ? "Save changes" : typeLabel && typeLabel !== "Sales invoice" ? `Create ${typeLabel.toLowerCase()}` : "Create invoice"}
            </Button>
            <div className="mt-1 flex flex-wrap gap-1">
              <Button type="button" variant="ghost" onClick={() => setShowPreview(true)} className={PANEL_ACTION}><Eye className="h-4 w-4" />Preview</Button>
              {!isEditing && <Button type="button" variant="ghost" disabled={saving} onClick={() => handleSubmit(true)} className={PANEL_ACTION}><Save className="h-4 w-4" />Save as draft</Button>}
            </div>
          </Card>

          <Card className="p-6 shadow-elegant-sm">
            <NrsLogo />
            <h2 aria-live="polite" className="mb-3 font-semibold">{left === 0 ? "Ready for NRS" : left === 1 ? "One thing left before NRS" : `${left} things left before NRS`}</h2>
            <CheckList rows={checks} />
            {notices.map(({ area, messages, fix }) => (
              <div key={area} className="panel-in mt-3 flex items-start gap-2.5 rounded-xl bg-warning/10 p-3 text-sm">
                <CircleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <div className="min-w-0 flex-1 space-y-1">
                  {messages.slice(0, 3).map((message) => <p key={message} className="break-words font-medium">{message}</p>)}
                  {messages.length > 3 && <p className="text-muted-foreground">and {messages.length - 3} more</p>}
                  {fix}
                </div>
              </div>
            ))}
            {selectedCustomer && isConsumer(selectedCustomer) && saleType === "B2C" && <p className="mt-3 text-sm text-muted-foreground">For a person, NRS needs only their name.</p>}
            <p className="mt-4 text-sm text-muted-foreground">{isEditing ? "Saving" : "Creating the invoice"} doesn't send it to NRS. A finance officer or admin does that after checking it.</p>
          </Card>
        </div>
      </div>

      {showPreview && <InvoicePreview document={paper} open onOpenChange={setShowPreview} />}
      {sheet && (
        <CustomerSheet customer={sheet.customer} name={sheet.name} customers={customers} onClose={() => setSheet(null)}
          onSaved={(customer) => { setJustSaved(customer); chooseCustomer(customer.id); if (sheet.customer) setChosenSaleType(null); setSheet(null); }} />
      )}
    </div>
  );
}
