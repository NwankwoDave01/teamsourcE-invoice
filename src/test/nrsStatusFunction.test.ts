// @vitest-environment node
// Runs the real nrs-status function against fake reads and a fake NRS.
import { resolve } from "node:path";
import { build, type Plugin } from "esbuild";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
let handler: (request: Request) => Promise<Response>;
let tables: Record<string, Row[]>;
let allowed: boolean;
let claim: { data: Row | null; error: Row | null };
const nrs = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const saved = vi.fn<(name: string, args: Row) => void>();

function from(table: string) {
  let single = false;
  const builder = {
    select: () => builder, eq: () => builder,
    maybeSingle: () => { single = true; return builder; },
    then: (done: (value: unknown) => unknown) => Promise.resolve({ data: single ? tables[table][0] ?? null : tables[table], error: null }).then(done),
  };
  return builder;
}
const rpc = async (name: string, args: Row = {}) => {
  if (name === "current_mfa_access_state") return { data: { session_active: true, requires_mfa: false }, error: null };
  if (name === "can_manage_invoices") return { data: allowed, error: null };
  if (name === "nrs_read_taxpayer_secrets") return { data: [{ api_key: "test-key", api_secret: "test-secret" }], error: null };
  saved(name, args);
  if (name === "nrs_claim_payment_update") return claim;
  return { data: name === "nrs_record_invoice_check" ? "recorded" : null, error: null };
};

const stubs: Plugin = {
  name: "deno-imports",
  setup(b) {
    b.onResolve({ filter: /^(https:|npm:)/ }, ({ path }) => ({ path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
      contents: path.includes("supabase-js") ? "export const createClient = () => globalThis.__nrsStatusTest"
        : path.includes("node-forge") ? "export default { pki: { publicKeyFromPem: () => ({ encrypt: () => 'x'.repeat(256) }) }, util: { encodeUtf8: (v) => v } }"
          : "export default { toDataURL: async () => 'data:image/png;base64,AAAA' }",
    }));
  },
};

beforeAll(async () => {
  const result = await build({
    entryPoints: [resolve(process.cwd(), "supabase/functions/nrs-status/index.ts")],
    bundle: true, write: false, format: "iife", platform: "neutral", target: "es2022", plugins: [stubs],
  });
  Object.assign(globalThis, { __nrsStatusTest: { auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) }, rpc, from } });
  new Function("Deno", "fetch", "console", result.outputFiles[0].text)(
    { env: { get: () => "test" }, serve: (fn: typeof handler) => { handler = fn; } }, nrs, { log() {}, warn() {}, error() {} });
});

const IRN = "INV001-ABCDEFGH-20261201";
const signedInvoice = { id: "inv-1", company_id: "co-1", irn: IRN, status: "Signed", submission_status: "signed", nrs_signed_at: "2026-12-01" };
const stuckInvoice = { ...signedInvoice, status: "Validated", submission_status: "timeout", nrs_signed_at: null };
const answer = (status: number, body: unknown) => nrs.mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.clearAllMocks();
  allowed = true;
  claim = { data: { id: "up-1", irn: IRN, payment_status: "PARTIAL", amount: 40 }, error: null };
  tables = {
    invoices: [{ ...signedInvoice }],
    nrs_submission_attempts: [{ status: "succeeded", environment: "sandbox", started_at: "2026-12-01" }],
    companies: [{ nrs_environment: "sandbox", nrs_service_id: "ABCDEFGH", nrs_sandbox_base_url: "https://sandbox.einvoice.nrs.gov.ng", nrs_production_base_url: "https://einvoice.nrs.gov.ng" }],
    nrs_taxpayer_crypto: [{ public_key: "BEGIN PUBLIC KEY", certificate: "cert" }],
  };
});
const stuck = () => {
  tables.invoices = [{ ...stuckInvoice }];
  tables.nrs_submission_attempts = [{ status: "unknown", environment: "sandbox", started_at: "2026-12-01" }];
};

async function call(action: string) {
  const response = await handler(new Request("https://fn.invalid", {
    method: "POST", headers: { Authorization: "Bearer token" }, body: JSON.stringify({ invoice_id: "inv-1", action }),
  }));
  return { status: response.status, body: await response.json() as Row };
}
const args = (name: string) => saved.mock.calls.find(([called]) => called === name)?.[1];

describe("nrs-status: check", () => {
  it("only reads from NRS, and saves what it answered", async () => {
    answer(200, { code: 200, data: { payment_status: "PENDING", transmitted: false, delivered: false } });
    expect((await call("check")).body).toMatchObject({ ok: true, outcome: "found", payment_status: "PENDING" });
    expect(nrs.mock.calls).toHaveLength(1);
    expect(nrs.mock.calls[0][0]).toBe(`https://sandbox.einvoice.nrs.gov.ng/api/v1/invoice/confirm/${IRN}`);
    expect(nrs.mock.calls[0][1].method).toBe("GET");
    expect(args("nrs_record_invoice_check")).toMatchObject({ _outcome: "found", _qr_code: null });
  });

  it("makes the QR code when NRS turns out to have an unconfirmed invoice", async () => {
    stuck();
    answer(200, { code: 200, data: { payment_status: "PENDING" } });
    await call("check");
    expect(args("nrs_record_invoice_check")).toMatchObject({ _outcome: "found", _qr_code: "data:image/png;base64,AAAA" });
  });

  it("changes nothing when that QR code cannot be made", async () => {
    stuck();
    tables.nrs_taxpayer_crypto = [];
    answer(200, { code: 200, data: { payment_status: "PENDING" } });
    expect((await call("check")).body).toMatchObject({ ok: false, code: "QR_FAILED" });
    expect(args("nrs_record_invoice_check")).toBeUndefined();
  });

  it("trusts 'not found' only for the business that sent the invoice", async () => {
    stuck();
    const missing = { code: 404, error: { details: "invoice not found" }, message: "error has occurred" };
    answer(404, missing);
    expect((await call("check")).body).toMatchObject({ outcome: "not_found" });
    tables.companies[0].nrs_service_id = "OTHER123";
    answer(404, missing);
    expect((await call("check")).body).toMatchObject({ outcome: "unclear" });
  });

  it("asks the NRS system the invoice was sent to", async () => {
    tables.companies[0].nrs_environment = "production";
    answer(200, { data: { payment_status: "PAID" } });
    await call("check");
    expect(nrs.mock.calls[0][0]).toContain("https://sandbox.");
  });

  it("saves nothing when NRS cannot be reached", async () => {
    nrs.mockRejectedValue(new Error("offline"));
    expect((await call("check")).body).toMatchObject({ ok: false, code: "NRS_UNREACHABLE" });
    expect(saved).not.toHaveBeenCalled();
  });

  it.each([
    ["a practice invoice", () => { tables.invoices[0].irn = "NRS-16VBD"; }, 409],
    ["an invoice with no result to check", () => { stuck(); tables.nrs_submission_attempts = [{ status: "failed", environment: "sandbox", started_at: "2026-12-01" }]; }, 409],
    ["someone without permission", () => { allowed = false; }, 404],
  ])("never contacts NRS for %s", async (_label, change, status) => {
    change();
    expect((await call("check")).status).toBe(status);
    expect(nrs).not.toHaveBeenCalled();
  });
});

describe("nrs-status: payment", () => {
  it("sends the amount of a part payment", async () => {
    answer(200, { code: 200, data: { ok: true } });
    expect((await call("payment")).body).toMatchObject({ ok: true, result: "confirmed" });
    expect(nrs.mock.calls[0][1]).toMatchObject({ method: "PATCH", body: '{"payment_status":"PARTIAL","amount":40}' });
    expect(args("nrs_finish_payment_update")).toMatchObject({ _id: "up-1", _status: "confirmed" });
  });

  it("sends no amount when the invoice is fully paid", async () => {
    claim.data = { id: "up-1", irn: IRN, payment_status: "PAID", amount: null };
    answer(200, { data: { ok: true } });
    await call("payment");
    expect(nrs.mock.calls[0][1].body).toBe('{"payment_status":"PAID"}');
  });

  it("keeps the result unknown when NRS does not answer", async () => {
    nrs.mockRejectedValue(new Error("timeout"));
    expect((await call("payment")).body).toMatchObject({ ok: false, result: "unknown" });
    expect(args("nrs_finish_payment_update")).toMatchObject({ _status: "unknown" });
  });

  it("sends nothing when the database refuses, and says why", async () => {
    claim = { data: null, error: { code: "23514", message: "There is no new payment to tell NRS about" } };
    expect((await call("payment")).body).toMatchObject({ error: "There is no new payment to tell NRS about" });
    expect(nrs).not.toHaveBeenCalled();
  });

  it("refuses an unsigned invoice", async () => {
    stuck();
    expect((await call("payment")).body).toMatchObject({ code: "NOT_SIGNED" });
    expect(nrs).not.toHaveBeenCalled();
  });
});
