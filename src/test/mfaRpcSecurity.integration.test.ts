import { describe, expect, it } from "vitest";

const env = process.env;
const enabled = env.MFA_RPC_TEST_ENABLE === "true";
const supabaseUrl = env.MFA_RPC_TEST_SUPABASE_URL ?? "";
const publishableKey = env.MFA_RPC_TEST_PUBLISHABLE_KEY ?? "";
const userId = env.MFA_RPC_TEST_USER_ID ?? "";
const offToken = env.MFA_RPC_TEST_OFF_AAL1_TOKEN ?? "";
const requiredAal1Token = env.MFA_RPC_TEST_REQUIRED_AAL1_TOKEN ?? "";
const requiredAal2Token = env.MFA_RPC_TEST_REQUIRED_AAL2_TOKEN ?? "";
const configured = enabled && Boolean(supabaseUrl && publishableKey && userId && offToken && requiredAal1Token && requiredAal2Token);

function decodeClaims(token: string): Record<string, unknown> {
  const payload = token.split(".")[1];
  if (!payload) throw new Error("Invalid test JWT");
  return JSON.parse(Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as Record<string, unknown>;
}

function assertSafeTarget() {
  const url = new URL(supabaseUrl);
  if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co")) {
    throw new Error("MFA RPC integration tests require an HTTPS Supabase staging project URL");
  }
  if (url.hostname.startsWith("nsfkeojunstyzueguzxx.")) {
    throw new Error("Refusing to run MFA RPC tests against the live TS-Flow Supabase project");
  }
}

async function callRpc(token: string, name: string, body: Record<string, unknown>) {
  return fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: publishableKey,
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

const suite = configured ? describe : describe.skip;

suite("MFA direct PostgREST RPC enforcement (isolated staging only)", () => {
  it("keeps rollout-off AAL1 access, blocks required AAL1, and allows AAL2", async () => {
    assertSafeTarget();
    const offClaims = decodeClaims(offToken);
    const aal1Claims = decodeClaims(requiredAal1Token);
    const aal2Claims = decodeClaims(requiredAal2Token);
    expect(offClaims.role).toBe("authenticated");
    expect(aal1Claims.sub).toBe(userId);
    expect(aal1Claims.sub).toBe(aal2Claims.sub);
    expect(aal1Claims.aal).toBe("aal1");
    expect(aal2Claims.aal).toBe("aal2");

    const offState = await callRpc(offToken, "current_mfa_access_state", {});
    expect(offState.status).toBe(200);
    expect((await offState.json()).requires_mfa).toBe(false);
    const offRpc = await callRpc(offToken, "is_super_admin", { _user_id: userId });
    expect(offRpc.status).toBe(200);

    const aal1State = await callRpc(requiredAal1Token, "current_mfa_access_state", {});
    expect(aal1State.status).toBe(200);
    expect((await aal1State.json()).requires_mfa).toBe(true);
    const blocked = await callRpc(requiredAal1Token, "is_super_admin", { _user_id: userId });
    expect(blocked.status).toBe(403);
    const blockedBody = await blocked.json();
    expect(blockedBody.code).toBe("PT403");
    expect(blockedBody.details).toBe("mfa_required");

    const allowed = await callRpc(requiredAal2Token, "is_super_admin", { _user_id: userId });
    expect(allowed.status).toBe(200);
  });
});

if (!configured) {
  describe.skip("MFA direct PostgREST RPC enforcement requires staging tokens", () => {
    it("is enabled only with disposable test identities and a non-production Supabase project", () => {});
  });
}
