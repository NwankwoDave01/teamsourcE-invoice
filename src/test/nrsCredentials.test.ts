import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canAdministerCredentials, isSigningReady, credentialSaveBody, parseCredentialStatus } from "@/lib/nrs/credentialContract";

const credentialFunction = readFileSync(
  resolve(process.cwd(), "supabase/functions/nrs-credentials/index.ts"),
  "utf8",
);

const metadata = {
  environment: "sandbox", api_key_configured: true, api_secret_configured: true,
  taxpayer_password_configured: false, verified: false, verified_at: null, last_error: null,
};

describe("tenant credential contract", () => {
  it("strips raw stored secrets from returned metadata", () => {
    const r = parseCredentialStatus({ ...metadata, api_key: "test-key", api_secret: "test-secret", public_key: "test-public", certificate: "test-cert" });
    expect(JSON.stringify(r)).not.toMatch(/test-key|test-secret|test-public|test-cert/);
    expect(r.api_key_configured).toBe(true);
    expect(r.credentials_verified).toBe(false);
  });
  it("reads live v13 fields and treats missing booleans as unknown", () => {
    const r = parseCredentialStatus({ environment: "sandbox", connection_status: "connected", credentials_verified: true, crypto_configured: false, api_key_configured: true, api_secret_configured: true });
    expect(r.connection_status).toBe("connected");
    expect(r.crypto_configured).toBe(false);
    expect(r.taxpayer_password_configured).toBeNull();
  });
  it("verification alone does not mean signing readiness", () => {
    const r = parseCredentialStatus({ ...metadata, credentials_verified: true });
    expect(isSigningReady(r)).toBe(false);
    expect(isSigningReady({ ...r, crypto_configured: true })).toBe(true);
  });
  it("never trusts a client-provided company ID for credential saves", () => {
    const input = { api_key: " test-key ", api_secret: " test-secret ", company_id: "wrong-tenant", environment: "production" };
    expect(credentialSaveBody(input)).toEqual({ action: "save", api_key: "test-key", api_secret: "test-secret" });
  });
  it("resolves the credential tenant from the authenticated user's Active membership", () => {
    expect(credentialFunction).toMatch(/getCompanyId\(admin, user\.id\)/);
    expect(credentialFunction).not.toMatch(/body\??\.company_id/);
    expect(credentialFunction).not.toMatch(/body\??\.environment/);
    expect(credentialFunction).toMatch(/\.eq\("user_id", userId\)[\s\S]*\.eq\("status", "Active"\)/);
  });
  it("does not send a taxpayer portal password", () => {
    const input = { api_key: "test-key", api_secret: "test-secret", taxpayer_password: "test-password" };
    expect(credentialSaveBody(input)).not.toHaveProperty("taxpayer_password");
  });
  it("requires both taxpayer API values rather than global fallbacks", () => {
    expect(() => credentialSaveBody({ api_key: "", api_secret: "test-secret" })).toThrow();
    expect(() => credentialSaveBody({ api_key: "test-key", api_secret: "" })).toThrow();
  });
  it("rejects stale metadata shapes rather than assuming successful configuration", () => {
    expect(() => parseCredentialStatus({ ready: true, environment: "sandbox" })).toThrow();
  });
  it("role-gates security-sensitive actions to company administrators", () => {
    expect(canAdministerCredentials(["company_admin"], "company-a")).toBe(true);
    expect(canAdministerCredentials(["super_admin"], "company-a")).toBe(true);
    expect(canAdministerCredentials(["finance_officer"], "company-a")).toBe(false);
    expect(canAdministerCredentials(["staff_user"], "company-a")).toBe(false);
    expect(credentialFunction).toMatch(/rpc\("can_manage_company"/);
    expect(credentialFunction).not.toMatch(/rpc\("can_manage_invoices"/);
  });
  it("requires active membership even for a super admin", () => {
    expect(canAdministerCredentials(["super_admin"], null)).toBe(false);
  });
  it("scopes secret reads, saves and deletion to the active company and saved environment", () => {
    expect(credentialFunction).toContain("taxpayerSecretScope(companyId, environment)");
    expect(credentialFunction).toMatch(/_company_id:\s*companyId,\s*_environment:\s*environment/);
    expect(credentialFunction).toMatch(/rpc\("nrs_delete_taxpayer_credentials",\s*\{[\s\S]*taxpayerSecretScope\(companyId, environment\)/);
    expect(credentialFunction).not.toContain('rpc("nrs_delete_credentials"');
    const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/20261209155112_nrs_taxpayer_credentials_environment_scoped_delete.sql"), "utf8");
    expect(migration).toContain("nrs_delete_taxpayer_credentials(uuid, text)");
    expect(migration).toContain("AND environment = _environment");
    expect(migration).toContain("DELETE FROM public.nrs_taxpayer_crypto");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.nrs_delete_taxpayer_credentials(uuid)");
    expect(migration).toContain("legacy.taxpayer_password_secret_id = s.id");
    expect(credentialFunction).not.toMatch(/\.from\("nrs_taxpayer_crypto"\)\.delete\(\)/);
  });
  it("re-reads Vault values before reporting a credential as verified", () => {
    expect(credentialFunction).toMatch(/nrs_read_taxpayer_secrets[\s\S]*secretsAvailable[\s\S]*credentialsVerified = !!creds\?\.verified && apiKeyConfigured && apiSecretConfigured/);
  });
});
