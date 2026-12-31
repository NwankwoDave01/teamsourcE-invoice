import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiRequest, ApiResponse } from "../../api/_lib/vercel";
import recoveryHandler from "../../api/admin/mfa-recovery";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  createAuthClient: vi.fn(),
  getAuthenticatedSession: vi.fn(),
  hasSameOrigin: vi.fn(),
  methodNotAllowed: vi.fn(),
  respondJson: vi.fn(),
  getMfaAccessState: vi.fn(),
  currentUser: "admin-a",
  db: {
    superAdmins: [] as string[],
    users: [] as string[],
    request: null as null | Record<string, unknown>,
    factors: [] as Array<{ id: string; factor_type: string; status: string }>,
    assignment: null as null | Record<string, unknown>,
    deleted: [] as string[],
    events: [] as string[],
    failDeleteId: "",
    failApprovalClaim: false,
    failAssignment: false,
  },
  admin: null as unknown,
}));

vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("../../api/_lib/session", () => ({
  createAuthClient: mocks.createAuthClient,
  getAuthenticatedSession: mocks.getAuthenticatedSession,
  hasSameOrigin: mocks.hasSameOrigin,
  methodNotAllowed: mocks.methodNotAllowed,
  respondJson: mocks.respondJson,
}));
vi.mock("../../api/_lib/mfa", () => ({ getMfaAccessState: mocks.getMfaAccessState }));

function tokenFor(userId: string, aal: "aal1" | "aal2" = "aal2", recentTotp = true) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    sub: userId,
    role: "authenticated",
    aal,
    amr: recentTotp ? [{ method: "totp", timestamp: now }] : [{ method: "password", timestamp: now }],
  };
  return `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
}

function makeQuery(table: string) {
  const filters: Record<string, unknown> = {};
  let operation = "select";
  let values: Record<string, unknown> = {};
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "limit", "in", "gt", "lte", "order"]) {
    query[method] = (...args: unknown[]) => {
      if (method === "eq" || method === "is" || method === "in" || method === "gt" || method === "lte") filters[String(args[0])] = args[1];
      return query;
    };
  }
  query.update = (next: Record<string, unknown>) => { operation = "update"; values = next; return query; };
  query.insert = (next: Record<string, unknown>) => { operation = "insert"; values = next; return query; };
  query.upsert = (next: Record<string, unknown>) => { operation = "upsert"; values = next; return query; };

  const resolve = (terminal: "then" | "single" | "maybeSingle" = "then") => {
    const db = mocks.db;
    if (table === "software_owners") {
      if (filters.user_id) return { data: db.superAdmins.includes(String(filters.user_id)) ? { user_id: filters.user_id } : null, error: null };
      // Someone added but not joined yet has no account here and never counts.
      return { data: [...db.superAdmins.map((user_id) => ({ user_id })), { user_id: null }], error: null };
    }
    if (table === "mfa_rollout_assignments") {
      if (operation === "upsert" && db.failAssignment) return { data: null, error: { code: "assignment_failed" } };
      if (operation === "upsert") { db.assignment = values; db.events.push("assignment"); }
      return { data: db.assignment, error: null };
    }
    if (table !== "mfa_recovery_requests") return { data: null, error: null };

    if (operation === "insert") {
      db.request = {
        id: "00000000-0000-0000-0000-000000000303", status: "pending", created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 30 * 60_000).toISOString(), ...values,
      };
      db.events.push(`insert:${String(db.request.status)}`);
      return { data: { ...db.request }, error: null };
    }
    if (operation === "update") {
      const row = db.request;
      if (!row || (filters.id && filters.id !== row.id)) return { data: null, error: null };
      if (filters.status && filters.status !== row.status) return { data: null, error: null };
      if (values.status === "approved" && db.failApprovalClaim) return { data: null, error: null };
      if (filters.lte && new Date(String(row.expires_at)).getTime() > new Date(String(filters.lte)).getTime()) return { data: null, error: null };
      if (filters.expires_at && new Date(String(row.expires_at)).getTime() <= new Date(String(filters.expires_at)).getTime()) return { data: null, error: null };
      Object.assign(row, values);
      db.events.push(`status:${String(values.status ?? row.status)}`);
      return terminal === "maybeSingle" ? { data: { id: row.id }, error: null } : { data: null, error: null };
    }
    const row = db.request;
    if (!row || (filters.id && filters.id !== row.id) || (filters.status && filters.status !== row.status)) return { data: null, error: null };
    if (filters.expires_at && new Date(String(row.expires_at)).getTime() <= new Date(String(filters.expires_at)).getTime()) return { data: null, error: null };
    return { data: { ...row }, error: null };
  };
  query.single = () => Promise.resolve(resolve("single"));
  query.maybeSingle = () => Promise.resolve(resolve("maybeSingle"));
  query.then = (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => Promise.resolve(resolve()).then(onFulfilled, onRejected);
  return query;
}

function createAdmin() {
  return {
    from: (table: string) => makeQuery(table),
    auth: {
      admin: {
        getUserById: vi.fn(async (id: string) => ({ data: { user: mocks.db.users.includes(id) ? { id } : null }, error: null })),
        mfa: {
          listFactors: vi.fn(async () => ({ data: { factors: mocks.db.factors }, error: null })),
          deleteFactor: vi.fn(async ({ id }: { id: string }) => {
            mocks.db.events.push(`delete:${id}`);
            if (id === mocks.db.failDeleteId) return { data: null, error: { code: "factor_delete_failed" } };
            mocks.db.deleted.push(id);
            return { data: {}, error: null };
          }),
        },
      },
    },
  };
}

function request(action: string, body: Record<string, unknown> = {}): ApiRequest {
  return {
    method: "POST", url: "/api/admin/mfa-recovery", query: {}, cookies: {},
    body: { action, ...body },
    headers: { host: "app.example.com", origin: "https://app.example.com" },
  } as unknown as ApiRequest;
}

function responseHarness() {
  const headers = new Map<string, unknown>();
  const result = { statusCode: 200, body: undefined as unknown };
  const response = {
    setHeader: (key: string, value: unknown) => { headers.set(key.toLowerCase(), value); },
    getHeader: (key: string) => headers.get(key.toLowerCase()),
    status: (statusCode: number) => { result.statusCode = statusCode; return response; },
    json: (body: unknown) => { result.body = body; return response; },
  };
  return { response: response as unknown as ApiResponse, result, headers };
}

async function call(action: string, body: Record<string, unknown> = {}) {
  const { response, result } = responseHarness();
  await recoveryHandler(request(action, body), response);
  return result;
}

const target = "00000000-0000-0000-0000-000000000202";

beforeEach(() => {
  mocks.createClient.mockReset();
  mocks.getAuthenticatedSession.mockReset();
  mocks.createAuthClient.mockReset();
  mocks.hasSameOrigin.mockReset();
  mocks.methodNotAllowed.mockReset();
  mocks.respondJson.mockReset();
  mocks.getMfaAccessState.mockReset();
  vi.stubEnv("MFA_ADMIN_RECOVERY_ENABLED", "true");
  vi.stubEnv("SUPABASE_URL", "https://staging.supabase.co");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "publishable-test-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role-test-key");
  mocks.db.superAdmins = ["admin-a", "admin-b"];
  mocks.db.users = [target];
  mocks.db.request = null;
  mocks.db.factors = [
    { id: "primary", factor_type: "totp", status: "verified" },
    { id: "backup", factor_type: "totp", status: "verified" },
    { id: "pending", factor_type: "totp", status: "unverified" },
  ];
  mocks.db.assignment = null;
  mocks.db.deleted = [];
  mocks.db.events = [];
  mocks.db.failDeleteId = "";
  mocks.db.failApprovalClaim = false;
  mocks.db.failAssignment = false;
  mocks.currentUser = "admin-a";
  mocks.getAuthenticatedSession.mockResolvedValue({ user: { id: mocks.currentUser }, accessToken: tokenFor(mocks.currentUser) });
  mocks.createAuthClient.mockReturnValue({});
  mocks.hasSameOrigin.mockReturnValue(true);
  mocks.getMfaAccessState.mockResolvedValue({ enforcement_required: false, requires_mfa: true, has_verified_totp: true, aal: "aal2", aal2: true, session_active: true });
  mocks.methodNotAllowed.mockImplementation((_res: ApiResponse, allowed: string) => { throw new Error(`method not allowed: ${allowed}`); });
  mocks.respondJson.mockImplementation((res: ApiResponse, status: number, body: unknown) => { res.status(status).json(body); });
  mocks.admin = createAdmin();
  mocks.createClient.mockReturnValue(mocks.admin);
});

afterEach(() => vi.unstubAllEnvs());

describe("two-person MFA recovery", () => {
  it("stays disabled by default and does not create a privileged client", async () => {
    vi.stubEnv("MFA_ADMIN_RECOVERY_ENABLED", "false");
    const result = await call("request", { targetUserId: target, reason: "case 1001 verified" });
    expect(result.statusCode).toBe(503);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("says whether it is switched on without touching anything", async () => {
    expect((await call("status")).body).toEqual({ enabled: true });
    vi.stubEnv("MFA_ADMIN_RECOVERY_ENABLED", "false");
    expect((await call("status")).body).toEqual({ enabled: false });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("refuses anyone who is not on the super admin list", async () => {
    mocks.db.superAdmins = ["admin-b", "admin-c"];
    expect((await call("request", { targetUserId: target, reason: "case 1010 verified" })).statusCode).toBe(403);
    expect(mocks.db.request).toBeNull();
  });

  it("requires a recent TOTP-backed AAL2 session", async () => {
    mocks.getAuthenticatedSession.mockResolvedValueOnce({ user: { id: "admin-a" }, accessToken: tokenFor("admin-a", "aal2", false) });
    const result = await call("request", { targetUserId: target, reason: "case 1002 verified" });
    expect(result.statusCode).toBe(403);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("recovers a superadmin target only with two other distinct superadmins and removes every TOTP factor", async () => {
    mocks.db.superAdmins = ["admin-a", "admin-b", target];
    const created = await call("request", { targetUserId: target, reason: "case 1003 verified by HR" });
    expect(created.statusCode).toBe(201);

    mocks.currentUser = "admin-b";
    mocks.getAuthenticatedSession.mockResolvedValue({ user: { id: "admin-b" }, accessToken: tokenFor("admin-b") });
    const approved = await call("approve", { requestId: "00000000-0000-0000-0000-000000000303" });

    expect(approved.statusCode).toBe(200);
    expect(mocks.db.deleted).toEqual(["primary", "backup", "pending"]);
    expect(mocks.db.assignment).toMatchObject({ user_id: target, reason: "mfa_recovery" });
    expect(mocks.db.request).toMatchObject({ status: "completed", approved_by: "admin-b" });
    expect(mocks.db.events.indexOf("status:approved")).toBeLessThan(mocks.db.events.indexOf("assignment"));
    expect(mocks.db.events.indexOf("assignment")).toBeLessThan(mocks.db.events.findIndex((event) => event.startsWith("delete:")));

    const replay = await call("approve", { requestId: "00000000-0000-0000-0000-000000000303" });
    expect(replay.statusCode).toBe(404);
    expect(mocks.db.deleted).toHaveLength(3);
  });

  it("records and blocks recovery when fewer than two independent superadmins remain", async () => {
    mocks.db.superAdmins = ["admin-a", target];
    const result = await call("request", { targetUserId: target, reason: "case 1004 verified by HR" });
    expect(result.statusCode).toBe(409);
    expect(result.body).toMatchObject({ code: "mfa_recovery_insufficient_approvers" });
    expect(mocks.db.request).toMatchObject({ status: "blocked", result_code: "insufficient_independent_superadmins" });
    expect(mocks.db.assignment).toBeNull();
    expect(mocks.db.deleted).toEqual([]);
  });

  it("prevents requester self-approval and target self-approval", async () => {
    await call("request", { targetUserId: target, reason: "case 1005 verified by HR" });
    const selfApproval = await call("approve", { requestId: "00000000-0000-0000-0000-000000000303" });
    expect(selfApproval.statusCode).toBe(403);
    mocks.db.superAdmins.push(target);
    mocks.currentUser = target;
    mocks.getAuthenticatedSession.mockResolvedValue({ user: { id: target }, accessToken: tokenFor(target) });
    const targetApproval = await call("approve", { requestId: "00000000-0000-0000-0000-000000000303" });
    expect(targetApproval.statusCode).toBe(403);
    expect(mocks.db.deleted).toEqual([]);
  });

  it("rejects expired approvals without touching factors", async () => {
    await call("request", { targetUserId: target, reason: "case 1006 verified by HR" });
    Object.assign(mocks.db.request!, { expires_at: new Date(Date.now() - 1_000).toISOString() });
    mocks.currentUser = "admin-b";
    mocks.getAuthenticatedSession.mockResolvedValue({ user: { id: "admin-b" }, accessToken: tokenFor("admin-b") });
    const result = await call("approve", { requestId: "00000000-0000-0000-0000-000000000303" });
    expect(result.statusCode).toBe(404);
    expect(mocks.db.deleted).toEqual([]);
  });

  it("does not impose re-enrollment when a concurrent approval fails to claim the pending request", async () => {
    await call("request", { targetUserId: target, reason: "case 1008 verified by HR" });
    mocks.db.failApprovalClaim = true;
    mocks.currentUser = "admin-b";
    mocks.getAuthenticatedSession.mockResolvedValue({ user: { id: "admin-b" }, accessToken: tokenFor("admin-b") });

    const result = await call("approve", { requestId: "00000000-0000-0000-0000-000000000303" });

    expect(result.statusCode).toBe(409);
    expect(mocks.db.assignment).toBeNull();
    expect(mocks.db.deleted).toEqual([]);
  });

  it("marks a claimed recovery failed if its re-enrollment requirement cannot be recorded", async () => {
    await call("request", { targetUserId: target, reason: "case 1009 verified by HR" });
    mocks.db.failAssignment = true;
    mocks.currentUser = "admin-b";
    mocks.getAuthenticatedSession.mockResolvedValue({ user: { id: "admin-b" }, accessToken: tokenFor("admin-b") });

    const result = await call("approve", { requestId: "00000000-0000-0000-0000-000000000303" });

    expect(result.statusCode).toBe(503);
    expect(mocks.db.request).toMatchObject({ status: "failed", result_code: "reenrollment_assignment_failed" });
    expect(mocks.db.assignment).toBeNull();
    expect(mocks.db.deleted).toEqual([]);
  });

  it("keeps the re-enrollment requirement and records partial factor deletion failure", async () => {
    await call("request", { targetUserId: target, reason: "case 1007 verified by HR" });
    mocks.db.failDeleteId = "backup";
    mocks.currentUser = "admin-b";
    mocks.getAuthenticatedSession.mockResolvedValue({ user: { id: "admin-b" }, accessToken: tokenFor("admin-b") });
    const result = await call("approve", { requestId: "00000000-0000-0000-0000-000000000303" });
    expect(result.statusCode).toBe(503);
    expect(mocks.db.assignment).toMatchObject({ user_id: target, reason: "mfa_recovery" });
    expect(mocks.db.request).toMatchObject({ status: "failed", result_code: "factor_removal_failed" });
    expect(mocks.db.deleted).toEqual(["primary"]);
  });
});
