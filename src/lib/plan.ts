import type { CompanyPlanRow } from "@/integrations/supabase/appSchema";

/** What a company has today. The database decides `pro`; the screens only follow it. */
export interface PlanState {
  pro: boolean;
  plan: "basic" | "pro";
  renews_on: string | null;
  trial_ends_at: string | null;
  trial_used: boolean;
}

/** Today in Nigeria, where plans start and end. */
export const planToday = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });

const paidPro = (state: Pick<PlanState, "plan" | "renews_on">, now: Date) => state.plan === "pro" && (!state.renews_on || state.renews_on >= planToday(now));
export const onTrial = (state: PlanState, now = new Date()) => state.pro && !paidPro(state, now);

/** The same rule as the database, for the software owner’s list of companies. */
export function planOf(row: Pick<CompanyPlanRow, "plan" | "renews_on" | "trial_started_at" | "trial_ends_at">, now = new Date()): PlanState {
  return {
    plan: row.plan, renews_on: row.renews_on, trial_ends_at: row.trial_ends_at, trial_used: Boolean(row.trial_started_at),
    pro: paidPro(row, now) || Boolean(row.trial_ends_at && new Date(row.trial_ends_at) > now),
  };
}

export type PlanName = "Basic" | "Pro" | "Trying Pro";
export const planName = (state: PlanState, now = new Date()): PlanName => !state.pro ? "Basic" : onTrial(state, now) ? "Trying Pro" : "Pro";

export function trialDaysLeft(state: PlanState, now = new Date()) {
  return state.trial_ends_at ? Math.max(0, Math.ceil((new Date(state.trial_ends_at).getTime() - now.getTime()) / 86_400_000)) : 0;
}
export const daysWords = (days: number) => days === 1 ? "1 day" : `${days} days`;

/** A paid date that has gone by. Invoicing carries on either way. */
export const paymentLate = (state: PlanState, now = new Date()) => Boolean(state.renews_on && state.renews_on < planToday(now));

/** The date to suggest when a payment is recorded: from the last paid day if that is still ahead, otherwise from today. */
export function nextRenewal(renewsOn: string | null, months: number, now = new Date()) {
  const today = planToday(now);
  const [year, month, day] = (renewsOn && renewsOn > today ? renewsOn : today).split("-").map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
}

/** What a payment was for. */
export type PaymentTerm = "month" | "year" | "first";
const TERMS: Record<PaymentTerm, string> = { month: "one month", year: "one year", first: "set-up and first year" };
export const paymentWords = (payment: { plan: "basic" | "pro"; term: PaymentTerm | null }) => `${payment.plan === "pro" ? "Pro" : "Basic"}${payment.term ? `, ${TERMS[payment.term]}` : ""}`;

const REFUSALS = [
  "Only a company administrator can start the trial", "This company already has Pro", "The free trial has already been used", "Only the software owner can do this",
  "Choose a date that has not passed", "The payment date cannot be in the future", "Enter a full email address", "Enter their name", "This email is already on the list", "The last super admin cannot be removed",
];
/** Plain words for a refusal. Anything unexpected never shows its technical text. */
export function planError(error: unknown) {
  const message = error && typeof error === "object" && "message" in error ? String(error.message) : "";
  return REFUSALS.includes(message) ? `${message}.` : "That didn’t work. Refresh the page and try again.";
}
