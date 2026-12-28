// @vitest-environment node
// Runs the real nrs-submit function against an in-memory database and a fake NRS.
import { resolve } from "node:path";
import { build, type Plugin } from "esbuild";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
interface World {
  invoice: Row; lines: Row[]; company: Row; customer: Row; crypto: Row | null;
  secrets: Row[]; attempts: Row[]; others?: Row[]; master?: Row[]; failTable?: string; onClaim?: () => void; failPending?: boolean;
}
let world: World;
let handler: (request: Request) => Promise<Response>;
const nrs = vi.fn<(url: string) => Promise<Response>>();

const rowsFor = (table: string): Row[] => ({
  invoices: [world.invoice, ...(world.others ?? [])], nrs_master_data: world.master ?? [], invoice_lines: world.lines, companies: [world.company],
  customers: [world.customer], nrs_taxpayer_crypto: world.crypto ? [world.crypto] : [],
  nrs_submission_attempts: world.attempts,
}[table] ?? []);

function query(table: string) {
  let patch: Row | null = null;
  let single = false;
  const filters: Array<[string, unknown]> = [];
  const run = () => {
    if (world.failTable === table) return { data: null, error: { message: "read failed" } };
    if (patch && table === "invoices" && patch.submission_status === "pending" && world.failPending) {
      return { data: null, error: { message: "write failed" } };
    }
    const rows = rowsFor(table).filter((row) => filters.every(([key, value]) => !(key in row) || row[key] === value));
    if (patch) { rows.forEach((row) => Object.assign(row, patch)); return { data: null, error: null }; }
    const copy = structuredClone(rows);
    return { data: single ? copy[0] ?? null : copy, error: null };
  };
  const builder = {
    select: () => builder, order: () => builder,
    eq: (key: string, value: unknown) => { filters.push([key, value]); return builder; },
    in: () => builder,
    maybeSingle: () => { single = true; return builder; },
    update: (value: Row) => { patch = value; return builder; },
    then: (done: (value: unknown) => unknown, fail?: (reason: unknown) => unknown) => Promise.resolve().then(run).then(done, fail),
  };
  return builder;
}

const rpc = async (name: string, args: Row = {}) => {
  if (name === "current_mfa_access_state") return { data: { session_active: true, requires_mfa: false }, error: null };
  if (name === "can_manage_invoices") return { data: true, error: null };
  if (name === "nrs_read_taxpayer_secrets") return { data: world.secrets, error: null };
  if (name === "nrs_claim_submission_attempt") {
    world.attempts.push({ id: "attempt-1", invoice_id: args._invoice_id, status: "processing" });
    world.onClaim?.();
    return { data: "attempt-1", error: null };
  }
  if (name === "nrs_finish_submission_attempt") {
    const attempt = world.attempts.find((row) => row.id === args._attempt_id && row.status === "processing");
    if (!attempt) return { data: null, error: { message: "Active submission attempt not found" } };
    Object.assign(attempt, { status: args._status, stage: args._stage, error_code: args._error_code });
    return { data: null, error: null };
  }
  throw new Error(`Unexpected rpc ${name}`);
};

const stubs: Plugin = {
  name: "deno-imports",
  setup(b) {
    b.onResolve({ filter: /^(https:|npm:)/ }, ({ path }) => ({ path, namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
      contents: path.includes("supabase-js") ? "export const createClient = (...a) => globalThis.__nrsTest.createClient(...a)"
        : path.includes("node-forge") ? "export default { pki: { publicKeyFromPem: () => ({ encrypt: () => 'x'.repeat(256) }) }, util: { encodeUtf8: (v) => v } }"
          : "export default { toDataURL: async () => 'data:image/png;base64,AAAA' }",
    }));
  },
};

beforeAll(async () => {
  const result = await build({
    entryPoints: [resolve(process.cwd(), "supabase/functions/nrs-submit/index.ts")],
    bundle: true, write: false, format: "iife", platform: "neutral", target: "es2022", plugins: [stubs],
  });
  const client = { auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) }, rpc, from: query };
  Object.assign(globalThis, { __nrsTest: { createClient: () => client } });
  const deno = { env: { get: () => "test" }, serve: (fn: typeof handler) => { handler = fn; } };
  new Function("Deno", "fetch", "console", result.outputFiles[0].text)(
    deno, (url: string) => nrs(url), { log() {}, warn() {}, error() {} },
  );
});

const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
const party = { tin: "12345678-0001", email: "a@example.invalid", address_line1: "1 Road", city: "Ikeja", state: "NG-LA", country_code: "NG" };

beforeEach(() => {
  nrs.mockReset();
  nrs.mockImplementation(reply(200, { code: 200, data: { ok: true } }));
  world = {
    invoice: {
      id: "inv-1", company_id: "co-1", customer_id: "cu-1", customer_name: "Buyer", number: "INV-001",
      issue_date: "2026-12-01", due_date: "2026-12-31", status: "Ready", submission_status: "not_submitted",
      irn: null, subtotal: 100, tax: 7.5, total: 107.5, discount_total: 0, taxable_amount: 100, amount_paid: 0,
      nrs_payment_status: "PENDING", currency: "NGN", tax_currency_code: "NGN", invoice_type: "381",
      transaction_type: "B2B", invoice_kind: "B2B", payment_means_code: "30", nrs_signed_at: null, csid: null,
    },
    lines: [{
      id: "line-1", invoice_id: "inv-1", position: 0, description: "Chair", qty: 1, unit_price: 100, tax_rate: 7.5,
      line_total: 100, tax_category: "S", discount_amount: 0, item_type: "goods", hsn_code: "9401.00",
      product_category: "Seats", unit_code: "EA",
    }],
    company: { id: "co-1", name: "Seller", nrs_business_id: "biz", nrs_service_id: "ABCDEFGH", nrs_environment: "sandbox",
      nrs_sandbox_base_url: "https://sandbox.einvoice.nrs.gov.ng", ...party },
    customer: { id: "cu-1", name: "Buyer", ...party },
    crypto: { company_id: "co-1", environment: "sandbox", active: true, public_key: "BEGIN PUBLIC KEY", certificate: "cert" },
    secrets: [{ api_key: "test-key", api_secret: "test-secret" }],
    attempts: [],
  };
});

async function submit() {
  const response = await handler(new Request("https://fn.invalid", {
    method: "POST", headers: { Authorization: "Bearer token" }, body: JSON.stringify({ invoice_id: "inv-1" }),
  }));
  return { status: response.status, body: await response.json() as Row };
}

describe("nrs-submit", () => {
  it("validates, signs and finishes the attempt for a good invoice", async () => {
    const { status, body } = await submit();
    expect(body).toMatchObject({ ok: true, irn: "INV001-ABCDEFGH-20261201" });
    expect(status).toBe(200);
    expect(nrs.mock.calls.map(([url]) => url.split("/").pop())).toEqual(["validate", "sign"]);
    expect(world.invoice).toMatchObject({ status: "Signed", submission_status: "signed" });
    expect(world.attempts).toMatchObject([{ status: "succeeded" }]);
  });

  it.each([
    ["status Signed", { status: "Signed", submission_status: "signed", nrs_signed_at: "2026-12-01" }],
    ["signing evidence with another status", { status: "Ready", nrs_signed_at: "2026-12-01" }],
  ])("never rejects or resends an already signed invoice (%s)", async (_label, patch) => {
    // The customer TIN is missing now, which used to turn the signed invoice into Rejected.
    Object.assign(world.invoice, patch);
    world.customer.tin = null;
    const before = structuredClone(world.invoice);
    const { status, body } = await submit();
    expect(status).toBe(409);
    expect(body).toMatchObject({ ok: false, code: "ALREADY_SIGNED" });
    expect(world.invoice).toEqual(before);
    expect(nrs).not.toHaveBeenCalled();
  });

  it.each([["unknown", "OUTCOME_UNKNOWN"], ["processing", "IN_PROGRESS"], ["succeeded", "ALREADY_SIGNED"]])(
    "changes nothing while an attempt is %s", async (attempt, code) => {
      world.attempts = [{ id: "old", invoice_id: "inv-1", status: attempt }];
      world.customer.tin = null;
      const before = structuredClone(world.invoice);
      expect((await submit()).body).toMatchObject({ ok: false, code });
      expect(world.invoice).toEqual(before);
      expect(nrs).not.toHaveBeenCalled();
    });

  it.each(["Draft", "Rejected"])("refuses a %s invoice", async (invoiceStatus) => {
    world.invoice.status = invoiceStatus;
    expect((await submit()).body).toMatchObject({ ok: false, code: "NOT_READY" });
    expect(world.attempts).toEqual([]);
  });

  it.each([
    ["signing certificate", () => { world.crypto = null; }, "load_taxpayer_crypto"],
    ["API keys", () => { world.secrets = []; }, "load_taxpayer_credentials"],
  ])("opens no attempt when the %s is missing", async (_label, remove, stage) => {
    remove();
    const before = structuredClone(world.invoice);
    expect((await submit()).body).toMatchObject({ ok: false, stage, retry_safe: true });
    expect(world.attempts).toEqual([]);
    expect(world.invoice).toEqual(before);
    expect(nrs).not.toHaveBeenCalled();
  });

  it.each(["customers", "invoice_lines", "companies"])("does not reject the invoice when %s cannot be read", async (table) => {
    world.failTable = table;
    expect((await submit()).body).toMatchObject({ ok: false, stage: "load_invoice_context", retry_safe: true });
    expect(world.invoice.status).toBe("Ready");
  });

  it("sends nothing when the invoice was edited while being prepared", async () => {
    world.onClaim = () => { world.lines[0].qty = 2; };
    expect((await submit()).body).toMatchObject({ ok: false, retry_safe: true });
    expect(world.attempts).toMatchObject([{ status: "failed", error_code: "INVOICE_CHANGED_BEFORE_SEND" }]);
    expect(nrs).not.toHaveBeenCalled();
  });

  it.each(["validate", "sign"])("does not call the invoice rejected when NRS already has it (%s)", async (step) => {
    nrs.mockImplementation(async (url) => url.endsWith(step)
      ? new Response(JSON.stringify({ message: "IRN already registered" }), { status: 409 })
      : new Response(JSON.stringify({ code: 200, data: { ok: true } })));
    expect((await submit()).body).toMatchObject({ ok: false, outcome: "unknown", retry_safe: false });
    expect(world.invoice).toMatchObject({ status: "Validated", submission_status: "timeout" });
    expect(world.attempts).toMatchObject([{ status: "unknown" }]);
  });

  it("releases the invoice when NRS cannot be reached before signing", async () => {
    nrs.mockRejectedValue(new Error("offline"));
    expect((await submit()).body).toMatchObject({ ok: false, retry_safe: true });
    expect(world.invoice).toMatchObject({ status: "Ready", submission_status: "not_submitted", irn: null });
    expect(world.attempts).toMatchObject([{ status: "failed" }]);
  });

  it("finishes the attempt when saving progress fails", async () => {
    world.failPending = true;
    expect((await submit()).body).toMatchObject({ ok: false });
    expect(world.attempts).toMatchObject([{ status: "failed", stage: "persist_pending" }]);
    expect(nrs).not.toHaveBeenCalled();
  });

  it("marks an NRS rejection as Rejected and keeps the reason", async () => {
    nrs.mockImplementation(reply(400, { code: 400, error: { details: "telephone must start with +" } }));
    expect((await submit()).body).toMatchObject({ ok: false, stage: "nrs_validate" });
    expect(world.invoice).toMatchObject({ status: "Rejected", submission_response: { response: { error: { details: "telephone must start with +" } } } });
    expect(world.attempts).toMatchObject([{ status: "failed" }]);
  });

  it("never releases or allows a resend once signing has started", async () => {
    nrs.mockImplementationOnce(reply(200, { code: 200 })).mockRejectedValueOnce(new Error("timeout"));
    const first = await submit();
    expect(first.body.retry_safe).not.toBe(true);
    expect(world.invoice.submission_status).toBe("timeout");
    expect(world.attempts).toMatchObject([{ status: "unknown" }]);
    expect((await submit()).body).toMatchObject({ code: "OUTCOME_UNKNOWN", outcome: "unknown" });
    expect(nrs).toHaveBeenCalledTimes(2);
  });

  it.each([["S", 7.5, "STANDARD_VAT"], ["Z", 0, "ZERO_VAT"], ["E", 0, "EXEMPTED"]])(
    "sends the official NRS tax code for category %s", async (category, tax, id) => {
      // A leftover 7.5% rate must not be charged on zero-rated or exempt lines.
      world.lines[0].tax_category = category;
      Object.assign(world.invoice, { tax, total: 100 + tax });
      expect((await submit()).body).toMatchObject({ ok: true });
      expect(world.attempts[0].request_payload).toMatchObject({
        tax_total: [{ tax_amount: tax, tax_subtotal: [{ taxable_amount: 100, tax_amount: tax, tax_category: { id, percent: tax } }] }],
      });
    });

  it("refuses out-of-scope lines without sending or rejecting the invoice", async () => {
    world.lines[0].tax_category = "O";
    Object.assign(world.invoice, { tax: 0, total: 100 });
    expect((await submit()).body).toMatchObject({ ok: false, code: "TAX_CATEGORY_NOT_IN_NRS_LIST", retry_safe: true });
    expect(nrs).not.toHaveBeenCalled();
    expect(world.attempts).toEqual([]);
    expect(world.invoice.status).toBe("Ready");
  });

  it("keeps the invoice Ready and lists every problem when the check fails", async () => {
    world.customer.tin = null;
    world.lines[0].unit_code = "CARTON";
    const before = structuredClone(world.invoice);
    const { status, body } = await submit();
    expect(status).toBe(422);
    expect(body).toMatchObject({ ok: false, stage: "local_validation", retry_safe: true,
      errors: ["Customer's TIN is missing.", 'Line 1: "CARTON" is not an NRS unit code. Choose a unit from the list.'] });
    expect(world.invoice).toEqual(before);
    expect(nrs).not.toHaveBeenCalled();
  });

  describe("credit and debit notes", () => {
    const signed = { id: "inv-0", company_id: "co-1", status: "Signed", irn: "INV000-ABCDEFGH-20261101", issue_date: "2026-11-01" };

    it.each(["380", "384", "393", "394"])("names the original invoice for type %s", async (type) => {
      Object.assign(world.invoice, { invoice_type: type, original_invoice_id: "inv-0" });
      world.others = [signed];
      expect((await submit()).body).toMatchObject({ ok: true });
      expect(world.attempts[0].request_payload).toMatchObject({
        invoice_type_code: type, billing_reference: [{ irn: signed.irn, issue_date: "2026-11-01" }],
      });
    });

    it.each([
      ["none is chosen", null, [signed], "ORIGINAL_INVOICE_REQUIRED"],
      ["it is not signed", "inv-0", [{ ...signed, status: "Ready", irn: null }], "ORIGINAL_INVOICE_INVALID"],
      ["it belongs to another company", "inv-0", [{ ...signed, company_id: "co-2" }], "ORIGINAL_INVOICE_REQUIRED"],
    ])("refuses when %s", async (_label, original, others, code) => {
      Object.assign(world.invoice, { invoice_type: "380", original_invoice_id: original });
      world.others = others;
      expect((await submit()).body).toMatchObject({ ok: false, code, retry_safe: true });
      expect(nrs).not.toHaveBeenCalled();
    });

    it("sends no reference on an ordinary invoice", async () => {
      await submit();
      expect(world.attempts[0].request_payload).not.toHaveProperty("billing_reference");
    });
  });

  describe("consumer sales", () => {
    beforeEach(() => { Object.assign(world.invoice, { transaction_type: "B2C", invoice_kind: null }); });

    it("sends a consumer's name only when their details are incomplete", async () => {
      Object.assign(world.customer, { tin: null, email: null, address_line1: null });
      expect((await submit()).body).toMatchObject({ ok: true });
      expect(world.attempts[0].request_payload).toMatchObject({ invoice_kind: "B2C", buyer_reference: "Buyer" });
      expect(world.attempts[0].request_payload).not.toHaveProperty("accounting_customer_party");
    });

    it("sends a consumer's details when they are complete", async () => {
      await submit();
      expect(world.attempts[0].request_payload).toMatchObject({ accounting_customer_party: { tin: "12345678-0001" } });
    });
  });

  it("sends the incorporation number when a business has no TIN, and tidies the phone number", async () => {
    Object.assign(world.customer, { tin: "", rc_number: "RN-847789", phone: "+234 801 234 5678" });
    expect((await submit()).body).toMatchObject({ ok: true });
    expect(world.attempts[0].request_payload).toMatchObject({ accounting_customer_party: { tin: "RN-847789", telephone: "+2348012345678" } });
  });

  it("turns typed state and local government names into NRS codes", async () => {
    world.master = [
      { resource_type: "states", code: "NG-LA", label: "Lagos" },
      { resource_type: "states", code: "NG-OG", label: "Ogun" },
      { resource_type: "lgas", code: "NG-LA-IKJ", label: "Ikeja", metadata: { state_code: "NG-LA" } },
    ];
    Object.assign(world.company, { state: "Lagos ", lga: "ikeja" });
    Object.assign(world.customer, { state: "Ogun State", lga: "Somewhere" });
    await submit();
    expect(world.attempts[0].request_payload).toMatchObject({
      accounting_supplier_party: { postal_address: { state: "NG-LA", lga: "NG-LA-IKJ" } },
      accounting_customer_party: { postal_address: { state: "NG-OG", lga: "Somewhere" } },
    });
  });
});
