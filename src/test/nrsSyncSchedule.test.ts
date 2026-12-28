// @vitest-environment node
// The weekly list refresh has no signed-in user, so its secret is the only way in.
import { resolve } from "node:path";
import { build } from "esbuild";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

let handler: (request: Request) => Promise<Response>;
const nrs = vi.fn(async () => new Response("{}", { status: 500 }));
const getUser = vi.fn(async () => ({ data: { user: null }, error: { message: "bad token" } }));

beforeAll(async () => {
  const result = await build({
    entryPoints: [resolve(process.cwd(), "supabase/functions/nrs-sync/index.ts")],
    bundle: true, write: false, format: "iife", platform: "neutral", target: "es2022",
    plugins: [{ name: "stub", setup(b) {
      b.onResolve({ filter: /^https:/ }, ({ path }) => ({ path, namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export const createClient = () => globalThis.__nrsSyncTest" }));
    } }],
  });
  const rows: Record<string, unknown> = {
    companies: { nrs_environment: "sandbox", nrs_sandbox_base_url: "https://sandbox.einvoice.nrs.gov.ng" },
    nrs_taxpayer_credentials: { api_key_secret_id: "a", api_secret_secret_id: "b" },
  };
  const from = (table: string) => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: rows[table], error: null }) };
    return query;
  };
  const rpc = async (name: string, args: { _secret?: string }) => name === "nrs_lists_company_for_secret"
    ? { data: args._secret === "right" ? "co-1" : null, error: null }
    : { data: [{ api_key: "key", api_secret: "secret" }], error: null };
  Object.assign(globalThis, { __nrsSyncTest: { auth: { getUser }, rpc, from } });
  new Function("Deno", "fetch", "console", result.outputFiles[0].text)(
    { env: { get: () => "test" }, serve: (fn: typeof handler) => { handler = fn; } }, nrs, { log() {}, error() {} });
});
beforeEach(() => { vi.clearAllMocks(); });

const call = (headers: Record<string, string>) => handler(new Request("https://fn.invalid", { method: "POST", headers, body: "{}" }));

it("refreshes with the right secret", async () => {
  expect(await (await call({ Authorization: "Bearer anon", "x-nrs-lists-secret": "right" })).json()).toMatchObject({ company_id: "co-1" });
  expect(nrs).toHaveBeenCalledTimes(9);
});

it.each([[{ Authorization: "Bearer anon", "x-nrs-lists-secret": "wrong" }], [{ Authorization: "Bearer anon" }]])("refuses %j", async (headers) => {
  expect((await call(headers as Record<string, string>)).status).toBe(401);
  expect(nrs).not.toHaveBeenCalled();
});
