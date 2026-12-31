import { useState } from "react";
import { ArrowLeft, Banknote, FileCheck2, Gem, Lock, Plus } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { BLUE_PANEL, CARD, IconTile, PageLoading } from "@/components/accounting/AccountingLook";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { ChangeLines, companyPlan, Line, LineList, ListCard, naira, Nothing, OwnerPage } from "@/components/owner/OwnerLook";
import { PhoneResetDialog } from "@/components/owner/PhoneResetDialog";
import { PlanDialog, type PlanDialogStart } from "@/components/owner/PlanDialog";
import { LoadError } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useOwnerAdmins, useOwnerCompanies, useOwnerCompany, usePhoneRequests, usePhoneResetOn } from "@/hooks/useOwner";
import { dayWords } from "@/lib/accounting/calendar";
import { formatNumber } from "@/lib/format";
import { daysWords, paymentWords, trialDaysLeft } from "@/lib/plan";
import { teamRoleLabels } from "@/lib/tenantAdmin";
import { cn } from "@/lib/utils";

const SHOWN = 5;

export default function OwnerCompanyPage() {
  const { id = "" } = useParams();
  const { user } = useAuth();
  const companies = useOwnerCompanies();
  const details = useOwnerCompany(id);
  const admins = useOwnerAdmins();
  const requests = usePhoneRequests();
  const resetOn = usePhoneResetOn();
  const [everyone, setEveryone] = useState(false);
  const [dialog, setDialog] = useState<PlanDialogStart | null>(null);
  const [lost, setLost] = useState<{ id: string; name: string } | null>(null);
  const item = companies.data?.filter((company) => company.id === id).map(companyPlan)[0];
  const back = <Button asChild variant="ghost" size="icon" className="h-9 w-9 shrink-0 text-muted-foreground"><Link to="/companies" aria-label="Back to companies"><ArrowLeft className="h-5 w-5" /></Link></Button>;

  if (!item) return (
    <OwnerPage title={<>{back}Company</>}><div className={CARD}>{companies.isError && !companies.data ? <LoadError subject="this company" onRetry={() => void companies.refetch()} retrying={companies.isFetching} />
      : companies.data ? <div className="px-6"><Nothing>This company was not found.</Nothing></div> : <PageLoading />}</div></OwnerPage>
  );
  const { company, state, name, late } = item;
  const people = details.data?.people ?? [];
  // Two super admins other than the person are needed, so the button only shows when it can work.
  const canReset = (person: { id: string; phone_code: boolean }) => resetOn && person.phone_code && person.id !== user?.id
    && (admins.data?.admins.filter((admin) => admin.joined && admin.user_id !== person.id).length ?? 0) >= 2 && !requests.data?.some((request) => request.user_id === person.id);
  const about = [["TIN", company.tin || "Not given"], ["Joined", dayWords(company.created_at)], ["Invoices", formatNumber(company.invoices)], ["Signed by NRS", formatNumber(company.signed)]];

  return (
    <OwnerPage title={<>{back}<CrmAvatar name={company.name} /><span className="min-w-0 break-words">{company.name}</span></>} actions={<Button className="gap-2" onClick={() => setDialog({ company: item, paid: true, choice: name === "Trying Pro" ? "pro" : state.plan })}><Plus className="h-4 w-4" />Record a payment</Button>}>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="space-y-4">
          <section aria-label="Plan" className={cn(BLUE_PANEL, "flex flex-wrap items-center gap-4")}>
            <span aria-hidden className="grid h-12 w-12 place-items-center rounded-xl bg-white/15">{state.pro ? <Gem className="h-6 w-6" /> : <FileCheck2 className="h-6 w-6" />}</span>
            <div className="min-w-0 flex-1"><p className="text-sm text-white/90">Plan</p><p className="text-2xl font-bold">{name}</p><p className="text-white/90">{name === "Trying Pro" ? `${daysWords(trialDaysLeft(state))} left` : !state.renews_on ? company.chosen_at ? "No end date" : "Not chosen yet" : `${late ? "Payment was due" : "Paid until"} ${dayWords(state.renews_on)}`}</p></div>
            <Button variant="secondary" className="bg-white text-primary hover:bg-white/90" onClick={() => setDialog({ company: item })}>Change plan</Button>
          </section>
          {!details.data ? <div className={CARD}>{details.isError ? <LoadError subject="the rest of this page" onRetry={() => void details.refetch()} retrying={details.isFetching} /> : <PageLoading />}</div> : <>
            <ListCard title="Payments">{details.data.payments.length === 0 ? <Nothing>No payments recorded yet.</Nothing> : <LineList>{details.data.payments.map((payment) => (
              <Line key={payment.id} icon={<IconTile icon={Banknote} hue="green" />} title={naira(Number(payment.amount))} note={`${paymentWords(payment)}. Covers until ${dayWords(payment.covers_until)}${payment.note ? `. ${payment.note}` : ""}`} right={<span className="text-muted-foreground">{dayWords(payment.paid_on)}</span>} />
            ))}</LineList>}</ListCard>
            <ListCard title="Plan changes"><ChangeLines changes={details.data.changes} empty="No plan changes yet." /></ListCard>
          </>}
        </div>
        <div className="space-y-4">
          <section aria-labelledby="about-company" className={cn(CARD, "px-5 py-4")}><h2 id="about-company" className="font-semibold">About</h2>
            <dl className="mt-1 text-sm">{about.map(([label, value]) => <div key={label} className="flex justify-between gap-4 py-1.5"><dt className="text-muted-foreground">{label}</dt><dd className="break-all text-right font-semibold">{value}</dd></div>)}</dl></section>
          {details.data && <ListCard title={<>People <span className="text-sm font-normal text-muted-foreground">{people.length}</span></>}>
            {people.length === 0 ? <Nothing>Nobody has joined yet.</Nothing> : <LineList>
              {(everyone ? people : people.slice(0, SHOWN)).map((person) => <Line key={person.id} icon={<CrmAvatar name={person.name} />} title={person.name} note={person.role ? teamRoleLabels[person.role as keyof typeof teamRoleLabels] ?? "Member" : "Member"}
                right={canReset(person) && <Button size="sm" variant="link" className="h-auto p-0" aria-label={`Lost phone: ${person.name}`} onClick={() => setLost(person)}>Lost phone</Button>} />)}
              {people.length > SHOWN && !everyone && <li className="py-3"><button type="button" className="text-sm font-medium text-primary hover:underline" onClick={() => setEveryone(true)}>See all {people.length}</button></li>}
            </LineList>}
          </ListCard>}
          <p className={cn(CARD, "flex gap-3 px-5 py-4 text-sm text-muted-foreground")}><Lock aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-success" />You see how many invoices they have, not what is in them.</p>
        </div>
      </div>
      {dialog && <PlanDialog start={dialog} onClose={() => setDialog(null)} />}
      {lost && <PhoneResetDialog target={{ person: lost }} onClose={() => setLost(null)} />}
    </OwnerPage>
  );
}
