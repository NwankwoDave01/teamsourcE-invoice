import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getMfaAccessState, mfaErrorResponse, requireMfaAal2 } from "../../api/_lib/mfa";

const state = {
  enforcement_required: true,
  requires_mfa: true,
  has_verified_totp: false,
  aal: "aal1" as const,
  aal2: false,
  session_active: true,
};

describe("server MFA authorization state", () => {
  it("validates rollout and AAL state from the authenticated database RPC", async () => {
    const client = { rpc: async (name: string) => ({ data: name === "current_mfa_access_state" ? state : null, error: null }) };
    await expect(getMfaAccessState(client)).resolves.toEqual(state);
  });

  it("fails closed when the state RPC is unavailable or malformed", async () => {
    await expect(getMfaAccessState({ rpc: async () => ({ data: null, error: new Error("offline") }) })).rejects.toThrow();
    await expect(getMfaAccessState({ rpc: async () => ({ data: { requires_mfa: false }, error: null }) })).rejects.toThrow("MFA access state could not be confirmed");
  });

  it("rejects AAL1 for required accounts with a stable mfa_required response", async () => {
    let caught: unknown;
    try { await requireMfaAal2({ rpc: async () => ({ data: state, error: null }) }); }
    catch (error) { caught = error; }
    expect(mfaErrorResponse(caught)).toEqual({ status: 403, body: { error: "Authenticator verification is required", code: "mfa_required" } });
  });

  it("rejects revoked sessions even when their JWT still claims AAL2", async () => {
    const revoked = { ...state, aal: "aal2" as const, aal2: true, session_active: false };
    let caught: unknown;
    try { await requireMfaAal2({ rpc: async () => ({ data: revoked, error: null }) }); }
    catch (error) { caught = error; }
    expect(mfaErrorResponse(caught)).toEqual({ status: 401, body: { error: "Your session has ended. Sign in again.", code: "session_revoked" } });
  });

  it("allows AAL2 and accounts that do not currently require MFA", async () => {
    const aal2 = { ...state, aal: "aal2" as const, aal2: true };
    await expect(requireMfaAal2({ rpc: async () => ({ data: aal2, error: null }) })).resolves.toEqual(aal2);
    await expect(requireMfaAal2({ rpc: async () => ({ data: { ...state, enforcement_required: false, requires_mfa: false }, error: null }) })).resolves.toBeTruthy();
  });

  it("requires active Auth session state for privileged Edge Function access", async () => {
    const { checkMfaAal2 } = await import("../../supabase/functions/_shared/mfa");
    const active = { rpc: async () => ({ data: { ...state, requires_mfa: false }, error: null }) };
    const revoked = { rpc: async () => ({ data: { ...state, requires_mfa: false, session_active: false }, error: null }) };
    const missing = { rpc: async () => ({ data: { ...state, session_active: undefined }, error: null }) };
    await expect(checkMfaAal2(active)).resolves.toEqual({ allowed: true, unavailable: false, sessionActive: true });
    await expect(checkMfaAal2(revoked)).resolves.toEqual({ allowed: false, unavailable: false, sessionActive: false });
    await expect(checkMfaAal2(missing)).resolves.toEqual({ allowed: false, unavailable: true, sessionActive: false });

    const invitedAal1 = { rpc: async () => ({ data: { ...state, requires_mfa: true, aal2: false }, error: null }) };
    await expect(checkMfaAal2(invitedAal1)).resolves.toEqual({ allowed: false, unavailable: false, sessionActive: true });
  });

  it("requires a live Auth session for invitation preflight while allowing AAL1", () => {
    const tenantAdminPath = join(process.cwd(), "supabase", "functions", "tenant-admin", "index.ts");
    const source = readFileSync(tenantAdminPath, "utf8");
    const sessionGuard = source.indexOf("if (!mfa.sessionActive)");
    const invitationAal2Exemption = source.indexOf('if (action !== "invitation_status" && !mfa.allowed)');
    expect(sessionGuard).toBeGreaterThan(-1);
    expect(invitationAal2Exemption).toBeGreaterThan(sessionGuard);
  });

  it("keeps every privileged Edge Function behind an explicit MFA-state check", () => {
    const functionsRoot = join(process.cwd(), "supabase", "functions");
    const privileged = readdirSync(functionsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({ name: entry.name, path: join(functionsRoot, entry.name, "index.ts") }))
      .filter(({ path }) => {
        try { return /SUPABASE_SERVICE_ROLE_KEY|SERVICE_ROLE_KEY/.test(readFileSync(path, "utf8")); }
        catch { return false; }
      });
    expect(privileged.length).toBeGreaterThan(0);
    for (const fn of privileged) {
      const source = readFileSync(fn.path, "utf8");
      expect(source, `${fn.name} must check MFA before privileged access`).toMatch(/current_mfa_access_state|checkMfaAal2/);
    }
  });
});
