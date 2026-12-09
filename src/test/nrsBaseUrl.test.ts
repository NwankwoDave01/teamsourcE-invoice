import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveNrsBaseUrl, validateNrsBaseUrl } from "../../supabase/functions/_shared/nrsBaseUrl";

describe("NRS outbound base URL validation", () => {
  it.each([
    ["sandbox", "https://sandbox.einvoice.nrs.gov.ng", "https://sandbox.einvoice.nrs.gov.ng"],
    ["sandbox", "https://eivc-k6z6d.ondigitalocean.app", "https://eivc-k6z6d.ondigitalocean.app"],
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
