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

  it("allows AAL2 and accounts that do not currently require MFA", async () => {
    const aal2 = { ...state, aal: "aal2" as const, aal2: true };
    await expect(requireMfaAal2({ rpc: async () => ({ data: aal2, error: null }) })).resolves.toEqual(aal2);
    await expect(requireMfaAal2({ rpc: async () => ({ data: { ...state, enforcement_required: false, requires_mfa: false }, error: null }) })).resolves.toBeTruthy();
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
