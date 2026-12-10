import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const draft = readFileSync("supabase/pending-migrations/20261109153000_self_service_business_registration.sql", "utf8");
const trigger = draft.split("CREATE OR REPLACE FUNCTION public.handle_new_user()")[1]?.split("$function$;")[0] ?? "";
const rpc = draft.split("CREATE OR REPLACE FUNCTION public.complete_business_registration()")[1]?.split("$function$;")[0] ?? "";

// Source guards only. These do NOT establish live schema readiness or DB runtime behavior.
describe("staged registration SQL safety guards", () => {
  it("preserves invitation nonce validation and inactive membership after the self-service branch", () => {
    const registrationBranchEnd = trigger.indexOf("RETURN NEW;");
    const nonceGuard = trigger.indexOf("IF NEW.invited_at IS NULL");
    const profileWrite = trigger.indexOf("INSERT INTO public.profiles");
    const inactiveMembership = trigger.indexOf("VALUES (v_pending_company_id, NEW.id, 'Invited', NULL)");

    expect(trigger).toContain("v_auth_invite_nonce IS NULL");
    expect(trigger).toContain("tsflow_invitation_nonce' IS DISTINCT FROM v_auth_invite_nonce::text");
    expect(registrationBranchEnd).toBeGreaterThanOrEqual(0);
    expect(nonceGuard).toBeGreaterThan(registrationBranchEnd);
    expect(profileWrite).toBeGreaterThan(nonceGuard);
    expect(inactiveMembership).toBeGreaterThan(profileWrite);
  });
  it("creates only a pending row on self-service signup", () => {
    const branch = trigger.slice(trigger.indexOf("IF v_invitation_id IS NULL THEN"), trigger.indexOf("  -- Keep the one-time nonce check"));
    expect(branch).toContain("INSERT INTO public.pending_business_registrations");
    expect(branch).not.toMatch(/INSERT INTO public\.(companies|company_members|user_roles|profiles)/);
    expect(trigger.indexOf("FROM public.company_invitations")).toBeLessThan(trigger.indexOf("tsflow_signup_intent"));
  });
  it("binds provisioning to auth.uid and confirmed matching email before any writes or completed return", () => {
    expect(rpc).toContain("v_uid uuid := auth.uid()");
    expect(rpc.replace(/\s+/g, " ")).toContain("WHERE user_id = v_uid FOR UPDATE");
    const guard = rpc.indexOf("IF v_confirmed IS NULL OR v_email IS DISTINCT FROM v_reg.email THEN");
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(rpc.indexOf("IF v_reg.status = 'completed' THEN"));
    expect(guard).toBeLessThan(rpc.indexOf("INSERT INTO public.companies"));
    expect(rpc).toContain("VALUES (v_uid, v_company_id, 'company_admin')");
  });
  it("locks before idempotent completion checks and excludes browser access to pending rows", () => {
    expect(rpc.indexOf("FOR UPDATE")).toBeLessThan(rpc.indexOf("IF v_reg.status = 'completed' THEN"));
    expect(rpc.indexOf("IF v_reg.status = 'completed' THEN")).toBeLessThan(rpc.indexOf("INSERT INTO public.companies"));
    expect(draft).toContain("REVOKE ALL ON public.pending_business_registrations FROM PUBLIC, anon, authenticated");
    expect(draft).toContain("ALTER TABLE public.pending_business_registrations ENABLE ROW LEVEL SECURITY");
    expect(draft).toContain("REVOKE ALL ON FUNCTION public.complete_business_registration() FROM PUBLIC, anon");
  });
  it("cannot provision using a guessed TIN while the policy is unresolved", () => {
    expect(draft).not.toContain("NG-PENDING");
    const disabled = rpc.indexOf("RAISE EXCEPTION 'Business registration provisioning is not enabled");
    expect(disabled).toBeGreaterThan(0);
    expect(disabled).toBeLessThan(rpc.indexOf("INSERT INTO public.profiles"));
  });
});
