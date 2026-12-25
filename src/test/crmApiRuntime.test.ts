// @vitest-environment node
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiRequest, ApiResponse } from "../../api/_lib/vercel";
import { deliverWebhook, secretsMatch, signWebhook, verifyTurnstile, type ClaimedDelivery } from "../../api/_lib/crmRuntime";

const rpc = vi.fn();
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: (...args: unknown[]) => rpc(...args) }) }));

const { default: handler } = await import("../../api/crm/[action]");
const FORM = "3f0c0a52-6f0e-4d0e-9b52-0a6f0c6f5a11";
const WORKER_SECRET = "w".repeat(40);

async function call(action: string, init: Partial<{ method: string; headers: Record<string, string>; query: Record<string, string>; body: unknown }> = {}) {
  const out = { status: 0, body: undefined as unknown, headers: {} as Record<string, unknown> };
  const res = {
    setHeader(name: string, value: unknown) { out.headers[name] = value; return res; },
    status(code: number) { out.status = code; return res; },
    json(body: unknown) { out.body = body; return res; },
  } as unknown as ApiResponse;
  await handler({ method: "GET", headers: {}, cookies: {}, ...init, query: { action, ...init.query } } as unknown as ApiRequest, res);
  return out;
}

const saved = { ...process.env };
beforeEach(() => {
  rpc.mockReset();
  Object.assign(process.env, { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: "service", CRM_WORKER_SECRET: WORKER_SECRET });
  delete process.env.TURNSTILE_SECRET_KEY;
});
afterEach(() => { process.env = { ...saved }; });

const delivery: ClaimedDelivery = {
  id: "d1", target_url: "https://hooks.example.com/x", signing_secret: "whsec_test", event_type: "lead.created",
  payload: { event: "lead.created", data: { id: "l1" } }, attempts: 1,
};
const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];

describe("CRM webhook delivery", () => {
  it("signs the exact body and connects to the address that was validated", async () => {
    const transport = vi.fn().mockResolvedValue(204);
    expect(await deliverWebhook(delivery, transport, publicDns)).toEqual({ status: 204, error: null });
    const [url, address, headers, body] = transport.mock.calls[0];
    expect(url.href).toBe("https://hooks.example.com/x");
    expect(address).toBe("93.184.216.34");
    expect(JSON.parse(body)).toEqual({ id: "d1", event: "lead.created", data: { id: "l1" } });
    const [, timestamp, signature] = headers["X-TSFlow-Signature"].match(/^t=(\d+),v1=([0-9a-f]{64})$/);
    expect(signature).toBe(createHmac("sha256", "whsec_test").update(`${timestamp}.${body}`).digest("hex"));
    expect(signWebhook("whsec_test", Number(timestamp), body)).toBe(headers["X-TSFlow-Signature"]);
  });

  it("never connects when DNS points inside the network", async () => {
    const transport = vi.fn();
    const result = await deliverWebhook(delivery, transport, async () => [{ address: "169.254.169.254", family: 4 }]);
    expect(result.status).toBeNull();
    expect(result.error).toContain("blocked private/internal IP");
    expect(transport).not.toHaveBeenCalled();
  });

  it("treats redirects and connection errors as failures", async () => {
    expect((await deliverWebhook(delivery, vi.fn().mockResolvedValue(302), publicDns)).error).toBe("Endpoint answered HTTP 302");
    expect(await deliverWebhook(delivery, vi.fn().mockRejectedValue(new Error("refused")), publicDns)).toEqual({ status: null, error: "refused" });
  });
});

describe("CRM API endpoint", () => {
  it("runs the webhook worker only for the scheduler's secret", async () => {
    for (const authorization of ["", "Bearer wrong", `Basic ${WORKER_SECRET}`]) {
      expect((await call("deliver-webhooks", { method: "POST", headers: { authorization } })).status).toBe(401);
    }
    expect((await call("deliver-webhooks", { headers: { authorization: `Bearer ${WORKER_SECRET}` } })).status).toBe(405);
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue({ data: [], error: null });
    expect(await call("deliver-webhooks", { method: "POST", headers: { authorization: `Bearer ${WORKER_SECRET}` } }))
      .toMatchObject({ status: 200, body: { claimed: 0, succeeded: 0 } });
  });

  it("rejects a missing or short worker secret", () => {
    expect(secretsMatch("", "")).toBe(false);
    expect(secretsMatch("short", "short")).toBe(false);
    expect(secretsMatch("x", undefined)).toBe(false);
    expect(secretsMatch(WORKER_SECRET, WORKER_SECRET)).toBe(true);
  });

  it("sends only a token hash to the database and passes its answer through", async () => {
    expect((await call("leads")).status).toBe(401);
    rpc.mockResolvedValue({ data: { status: 200, body: { data: [] } }, error: null });
    const result = await call("leads", { headers: { authorization: "Bearer tsf_secret" }, query: { limit: "5", company_id: "other" } });
    expect(result).toMatchObject({ status: 200, body: { data: [] }, headers: { "Cache-Control": "no-store" } });
    const [name, args] = rpc.mock.calls[0];
    expect(name).toBe("crm_api_request");
    expect(args).toMatchObject({ _operation: "list", _resource: "leads", _params: { limit: "5" } });
    expect(args._token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(args)).not.toContain("tsf_secret");
  });

  it("hides database errors and unknown resources", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    rpc.mockResolvedValue({ data: null, error: { code: "42P01", message: "relation secret_table" } });
    const failed = await call("leads", { headers: { authorization: "Bearer t" } });
    expect(failed.status).toBe(500);
    expect(JSON.stringify([failed.body, log.mock.calls])).not.toContain("secret_table");
    log.mockRestore();
    expect((await call("users")).status).toBe(404);
  });

  it("reports the CAPTCHA result truthfully and forwards text answers only", async () => {
    rpc.mockResolvedValue({ data: { status: 400, body: { error: "Complete the CAPTCHA and try again." } }, error: null });
    const result = await call("webform", { method: "POST", query: { id: FORM }, headers: { "x-real-ip": "203.0.113.9" }, body: { values: { full_name: "Ada", email: { $ne: 1 } }, captchaToken: "forged" } });
    expect(result.status).toBe(400);
    const args = rpc.mock.calls[0][1];
    expect(args).toMatchObject({ _captcha_verified: false, _values: { full_name: "Ada" } });
    expect(args._client_key).not.toContain("203.0.113.9");
    expect((await call("webform", { query: { id: "not-a-uuid" } })).status).toBe(404);
  });

  it("accepts a CAPTCHA only when Cloudflare confirms it", async () => {
    const answer = (success: boolean, status = 200) => vi.fn().mockResolvedValue(new Response(JSON.stringify({ success }), { status })) as unknown as typeof fetch;
    expect(await verifyTurnstile("t", answer(true))).toBe(false); // no server secret configured
    process.env.TURNSTILE_SECRET_KEY = "secret";
    expect(await verifyTurnstile("t", answer(true))).toBe(true);
    expect(await verifyTurnstile("t", answer(false))).toBe(false);
    expect(await verifyTurnstile("", answer(true))).toBe(false);
    expect(await verifyTurnstile("t", vi.fn().mockRejectedValue(new Error("down")) as unknown as typeof fetch)).toBe(false);
  });
});
