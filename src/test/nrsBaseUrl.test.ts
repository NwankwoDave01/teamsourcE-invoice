import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolveNrsBaseUrl,
  resolveNrsEnvironment,
  sanitizeNrsResponse,
  taxpayerSecretScope,
  validateNrsBaseUrl,
} from "../../supabase/functions/_shared/nrsBaseUrl";

describe("NRS outbound base URL validation", () => {
  it.each([
    ["sandbox", "https://sandbox.einvoice.nrs.gov.ng", "https://sandbox.einvoice.nrs.gov.ng"],
    ["production", "https://einvoice.nrs.gov.ng", "https://einvoice.nrs.gov.ng"],
  ])("accepts the exact approved %s origin %s", (environment, value, expected) => {
    expect(resolveNrsBaseUrl(value, environment)).toBe(expected);
    expect(validateNrsBaseUrl(value, environment)).toEqual({ ok: true, origin: expected });
  });

  it.each([
    ["http://einvoice.nrs.gov.ng", "production"],
    ["https://einvoice.nrs.gov.ng.attacker.example", "production"],
    ["https://other.nrs.gov.ng", "production"],
    ["https://sandbox.other.nrs.gov.ng", "sandbox"],
    ["https://api.nrs.gov.ng", "production"],
    ["https://attacker.example", "production"],
    ["https://user:password@einvoice.nrs.gov.ng", "production"],
    ["https://einvoice.nrs.gov.ng:8443", "production"],
    ["https://einvoice.nrs.gov.ng/path", "production"],
    ["https://einvoice.nrs.gov.ng/?target=internal", "production"],
    ["https://einvoice.nrs.gov.ng/#fragment", "production"],
    ["https://127.0.0.1", "production"],
    ["https://10.0.0.8", "sandbox"],
    ["https://192.168.1.2", "sandbox"],
    ["https://169.254.169.254", "sandbox"],
    ["https://localhost", "sandbox"],
    ["https://metadata.google.internal", "production"],
    ["http://[::1]", "sandbox"],
    ["https://[fd00::1]", "sandbox"],
    ["", "sandbox"],
    [null, "sandbox"],
    ["https://eivc-k6z6d.ondigitalocean.app", "production"],
    ["https://sandbox.einvoice.nrs.gov.ng", "production"],
    ["https://einvoice.nrs.gov.ng", "sandbox"],
    ["https://einvoice.nrs.gov.ng", "unknown"],
  ])("rejects an unapproved destination %s (%s)", (value, environment) => {
    expect(resolveNrsBaseUrl(value, environment)).toBeNull();
    expect(validateNrsBaseUrl(value, environment).ok).toBe(false);
  });

  it("does not honor an environment-unscoped Deno host override", () => {
    const root = globalThis as typeof globalThis & { Deno?: { env: { get: (key: string) => string } } };
    const original = root.Deno;
    Object.defineProperty(root, "Deno", {
      configurable: true,
      value: { env: { get: () => "attacker.example" } },
    });
    try {
      expect(resolveNrsBaseUrl("https://attacker.example", "production")).toBeNull();
    } finally {
      if (original === undefined) delete root.Deno;
      else Object.defineProperty(root, "Deno", { configurable: true, value: original });
    }
  });

  it("keeps tenant endpoints and secret scopes separate by company and environment", () => {
    const tenants = [
      {
        companyId: "synthetic-team-source",
        environment: "sandbox",
        configuredUrl: "https://sandbox.einvoice.nrs.gov.ng",
        tin: "TEAM-SANDBOX-TIN",
        businessId: "TEAM-BUSINESS",
        serviceId: "TEAM0001",
      },
      {
        companyId: "synthetic-customer-b",
        environment: "production",
        configuredUrl: "https://einvoice.nrs.gov.ng",
        tin: "CUSTOMER-B-TIN",
        businessId: "CUSTOMER-B-BUSINESS",
        serviceId: "CUST0002",
      },
    ];

    const resolved = tenants.map((tenant) => {
      const environment = resolveNrsEnvironment(tenant.environment);
      expect(environment).toBe(tenant.environment);
      return {
        ...tenant,
        environment,
        baseUrl: resolveNrsBaseUrl(tenant.configuredUrl, environment!),
        secretScope: taxpayerSecretScope(tenant.companyId, environment!),
      };
    });

    expect(resolved[0].baseUrl).toBe("https://sandbox.einvoice.nrs.gov.ng");
    expect(resolved[1].baseUrl).toBe("https://einvoice.nrs.gov.ng");
    expect(resolved[0].secretScope).toEqual({ _company_id: "synthetic-team-source", _environment: "sandbox" });
    expect(resolved[1].secretScope).toEqual({ _company_id: "synthetic-customer-b", _environment: "production" });
    expect(resolved[0].tin).not.toBe(resolved[1].tin);
    expect(resolved[0].businessId).not.toBe(resolved[1].businessId);
    expect(resolved[0].serviceId).not.toBe(resolved[1].serviceId);
  });

  it("fails closed for missing endpoints or invalid environments without a fallback", () => {
    expect(resolveNrsEnvironment("unknown")).toBeNull();
    expect(resolveNrsBaseUrl(null, "sandbox")).toBeNull();
    expect(resolveNrsBaseUrl("https://eivc-k6z6d.ondigitalocean.app", "sandbox")).toBeNull();
  });

  it("redacts secret fields and echoed credential values from NRS response data", () => {
    expect(sanitizeNrsResponse({
      message: "NRS echoed test-api-key-123456",
      api_secret: "leaked",
      certificate: "test-certificate",
      private_key: "test-private-key",
      nested: [{ note: "test-api-secret-123456" }],
    }, ["test-api-key-123456", "test-api-secret-123456", "test-certificate", "test-private-key"])).toEqual({
      message: "NRS echoed [REDACTED]",
      api_secret: "[REDACTED]",
      certificate: "[REDACTED]",
      private_key: "[REDACTED]",
      nested: [{ note: "[REDACTED]" }],
    });
    expect(sanitizeNrsResponse("short key was echoed: k1", ["k1"])).toBe("short key was echoed: [REDACTED]");
  });

  it("binds submission, resource sync, and credential access to the authorized tenant", () => {
    const submit = readFileSync(resolve(process.cwd(), "supabase/functions/nrs-submit/index.ts"), "utf8");
    const sync = readFileSync(resolve(process.cwd(), "supabase/functions/nrs-sync/index.ts"), "utf8");
    const credentials = readFileSync(resolve(process.cwd(), "supabase/functions/nrs-credentials/index.ts"), "utf8");

    expect(submit).toMatch(/\.eq\(\s*"id",\s*invoice\.company_id,\s*\)/);
    expect(submit).toContain("taxpayerSecretScope(invoice.company_id, environment)");
    expect(sync).toContain("taxpayerSecretScope(companyId, environment)");
    expect(sync).toMatch(/\.eq\(\s*"id",\s*companyId\s*\)/);
    expect(credentials).toContain("getCompanyId(admin, user.id)");
    expect(credentials).toContain("taxpayerSecretScope(companyId, environment)");
    expect(credentials).toContain('can_manage_company');
  });

  it("validates the company endpoint before a submission attempt can start", () => {
    const submit = readFileSync(resolve(process.cwd(), "supabase/functions/nrs-submit/index.ts"), "utf8");
    expect(submit.indexOf("resolveNrsBaseUrl(")).toBeLessThan(submit.indexOf('rpc("nrs_claim_submission_attempt"'));
    expect(submit.indexOf("resolveNrsBaseUrl(")).toBeLessThan(submit.indexOf('"persist_pending"'));
  });

  it("does not present a default endpoint in tenant settings", () => {
    const settings = readFileSync(resolve(process.cwd(), "src/components/nrs/NrsConnectionSettings.tsx"), "utf8");
    expect(settings).not.toMatch(/DEFAULT_NRS_(SANDBOX|PRODUCTION)_BASE_URL/);
    expect(settings).not.toMatch(/nrs_(sandbox|production)_base_url\.trim\(\)\s*\|\|/);
  });

  it.each(["nrs-submit", "nrs-sync", "nrs-credentials"])("validates and rejects redirects in %s outbound requests", (name) => {
    const source = readFileSync(resolve(process.cwd(), `supabase/functions/${name}/index.ts`), "utf8");
    const fetchCount = source.match(/await fetch\(/g)?.length ?? 0;
    const redirectErrorCount = source.match(/redirect:\s*["']error["']/g)?.length ?? 0;
    const baseUrlValidation = source.indexOf("resolveNrsBaseUrl(");
    const firstFetch = source.indexOf("await fetch(");

    expect(fetchCount).toBeGreaterThan(0);
    expect(redirectErrorCount).toBe(fetchCount);
    expect(baseUrlValidation).toBeGreaterThanOrEqual(0);
    expect(baseUrlValidation).toBeLessThan(firstFetch);
  });
});
