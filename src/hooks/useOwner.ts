import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { OwnerAdmins, OwnerCompanyDetails, OwnerCompanyRow, OwnerMe, OwnerMoney, OwnerPhoneRequest, PlanPricesRow } from "@/integrations/supabase/appSchema";
import { mfaChallenge, mfaListFactors, mfaVerify } from "@/lib/authSession";
import type { PaymentTerm } from "@/lib/plan";

type Reads = { owner_me: OwnerMe; owner_companies: OwnerCompanyRow[]; owner_money: OwnerMoney; owner_prices: PlanPricesRow; owner_admins: OwnerAdmins; owner_phone_requests: OwnerPhoneRequest[] };

async function read<K extends keyof Reads>(name: K): Promise<Reads[K]> {
  const { data, error } = await supabase.rpc(name);
  if (error) throw error;
  return data as unknown as Reads[K];
}
function useOwnerRead<K extends keyof Reads>(name: K, options: { refetchInterval?: number } = {}) {
  const uid = useAuth().user?.id;
  return useQuery({ queryKey: ["owner", uid, name], queryFn: () => read(name), enabled: Boolean(uid), ...options });
}

/** Whether the person signed in runs the software. Asking also marks when they were last here. */
export function useOwnerMe(enabled: boolean) {
  const { user, mfa } = useAuth();
  // Asked again once the phone code is in, because the answer changes with it.
  return useQuery({ queryKey: ["owner", user?.id, "owner_me", Boolean(mfa?.aal2)], queryFn: () => read("owner_me"), enabled, staleTime: Infinity });
}
export const useOwnerCompanies = () => useOwnerRead("owner_companies");
export const useOwnerMoney = () => useOwnerRead("owner_money");
export const useOwnerPrices = () => useOwnerRead("owner_prices");
export const useOwnerAdmins = () => useOwnerRead("owner_admins");
/** Another super admin may be waiting, and a request only lasts 30 minutes. */
export const usePhoneRequests = () => useOwnerRead("owner_phone_requests", { refetchInterval: 60_000 });

export function useOwnerCompany(id: string) {
  const uid = useAuth().user?.id;
  return useQuery({
    queryKey: ["owner", uid, "owner_company", id],
    queryFn: async (): Promise<OwnerCompanyDetails> => {
      const { data, error } = await supabase.rpc("owner_company", { p_company_id: id });
      if (error) throw error;
      return data as unknown as OwnerCompanyDetails;
    },
  });
}

export type PlanChange =
  | { kind: "set"; companyId: string; plan: "basic" | "pro" | "trial"; renewsOn: string | null }
  | { kind: "payment"; id: string; companyId: string; plan: "basic" | "pro"; amount: number; paidOn: string; coversUntil: string; note: string; term: PaymentTerm | null };

function useOwnerChange<T>(change: (value: T) => Promise<{ error: unknown }>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (value: T) => { const { error } = await change(value); if (error) throw error; },
    // Even after a failure the change may have gone through, so the lists are always asked again.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["owner"], predicate: (query) => query.queryKey[2] !== "owner_me" }),
  });
}

export const useChangePlan = () => useOwnerChange<PlanChange>(async (change) => change.kind === "set"
  ? supabase.rpc("owner_set_company_plan", { p_company_id: change.companyId, p_plan: change.plan, p_renews_on: change.renewsOn })
  : supabase.rpc("owner_record_plan_payment", {
    p_id: change.id, p_company_id: change.companyId, p_plan: change.plan, p_amount: change.amount, p_paid_on: change.paidOn, p_covers_until: change.coversUntil, p_note: change.note || null, p_term: change.term,
  }));
export const useSavePrices = () => useOwnerChange<PlanPricesRow>(async (prices) => supabase.rpc("owner_save_plan_prices", {
  p_basic_setup: prices.basic_setup, p_basic_year: prices.basic_year, p_pro_month: prices.pro_month, p_pro_year: prices.pro_year, p_shown: prices.shown_to_customers,
}));
export const useAddAdmin = () => useOwnerChange<{ email: string; name: string }>(async ({ email, name }) => supabase.rpc("owner_add_admin", { p_email: email, p_name: name }));
export const useRemoveAdmin = () => useOwnerChange<string>(async (id) => supabase.rpc("owner_remove_admin", { p_id: id }));

class PhoneResetError extends Error {
  constructor(readonly code: string | undefined) { super("Phone reset refused"); }
}
async function phoneReset(body: Record<string, string>) {
  const response = await fetch("/api/admin/mfa-recovery", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({})) as { code?: string; enabled?: boolean };
  if (!response.ok) throw new PhoneResetError(result.code);
  return result;
}

/** The reset can be switched off for the whole site; then no button for it is shown. */
export function usePhoneResetOn() {
  return useQuery({ queryKey: ["owner-phone-reset"], staleTime: Infinity, retry: false, queryFn: async () => Boolean((await phoneReset({ action: "status" })).enabled) }).data ?? false;
}

export type PhoneResetStep = { code: string } & ({ action: "request"; targetUserId: string; reason: string } | { action: "approve"; requestId: string });
export function usePhoneReset() {
  return useOwnerChange<PhoneResetStep>(async ({ code, ...step }) => {
    // The server only accepts this within minutes of a phone code, so it is asked for each time.
    try { await confirmPhoneCode(code); } catch { return { error: new PhoneResetError("wrong_code") }; }
    await phoneReset(step);
    return { error: null };
  });
}
export function phoneResetProblem(error: unknown) {
  const code = error instanceof PhoneResetError ? error.code : undefined;
  return code === "wrong_code" ? "That code was not accepted. Wait for the next one and try again."
    : code === "mfa_recovery_insufficient_approvers" ? "Two super admins other than this person are needed. Nothing was changed."
    : code === "mfa_recovery_approver_unavailable" ? "The person who asked is no longer a super admin. Nothing was changed."
    : "That didn’t work. Refresh the page and try again.";
}

/** A new challenge every time, so a code is never refused only because the page was open for long. */
export async function confirmPhoneCode(code: string, factorId?: string) {
  const id = factorId ?? (await mfaListFactors()).find((factor) => factor.status === "verified")?.id;
  if (!id) throw new Error("No phone is set up.");
  await mfaVerify(id, await mfaChallenge(id), code);
}
