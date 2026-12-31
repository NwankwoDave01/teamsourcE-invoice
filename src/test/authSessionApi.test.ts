import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiRequest, ApiResponse } from "../../api/_lib/vercel";
import authHandler, { parseRegistration, registrationOrigin } from "../../api/auth/[action]";
import supabaseHandler from "../../api/supabase-proxy";

const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  auth: {
    getSession: vi.fn(),
    getUser: vi.fn(),
    refreshSession: vi.fn(),
    signInWithPassword: vi.fn(),
    signOut: vi.fn(),
    verifyOtp: vi.fn(),
    updateUser: vi.fn(),
    signUp: vi.fn(),
    resend: vi.fn(),
    mfa: {
      listFactors: vi.fn(), enroll: vi.fn(), challenge: vi.fn(), verify: vi.fn(), unenroll: vi.fn(),
    },
  },
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: mocks.createServerClient,
}));

const user = {
  id: "user-a",
  email: "user@example.com",
  user_metadata: { display_name: "Example User" },
};
const activeSession = {
  access_token: "user-access-token",
  refresh_token: "user-refresh-token",
  expires_at: Math.floor(Date.now() / 1000) + 3600,
};
const noMfa = { enforcement_required: false, requires_mfa: false, has_verified_totp: false, aal: "aal1", aal2: false, session_active: true };

function makeRequest(
  method: string,
  url: string,
  body: unknown = {},
  headers: Record<string, string> = {},
): ApiRequest {
  const parsed = new URL(url, "https://app.example.com");
  const query: Record<string, string | string[]> = {};
  for (const [key, value] of parsed.searchParams) query[key] = value;
  const authRoute = parsed.pathname.startsWith("/api/auth/");
  if (authRoute) query.action = parsed.pathname.slice("/api/auth/".length);
  return {
    method,
    url: `${parsed.pathname}${parsed.search}`,
    query,
    cookies: {},
    body,
    headers: {
      host: "app.example.com",
      origin: "https://app.example.com",
      ...headers,
    },
  } as unknown as ApiRequest;
}

function makeResponse() {
  const headers = new Map<string, string | string[]>();
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    setHeader(name: string, value: string | number | readonly string[]) {
      headers.set(name.toLowerCase(), Array.isArray(value) ? [...value] : String(value));
      return this;
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    status(statusCode: number) {
      this.statusCode = statusCode;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
    send(body: unknown) {
      this.body = body;
      return this;
    },
  };
  return { response: response as unknown as ApiResponse, headers, result: response };
}

function setCookie(options: { cookies: { setAll: (cookies: unknown[], headers: Record<string, string>) => void } }) {
  options.cookies.setAll(
    [{ name: "__Host-tsflow-auth-token.0", value: "private-token", options: { path: "/", maxAge: 3600 } }],
    { "Cache-Control": "private, no-store" },
  );
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "publishable-key");
  vi.stubEnv("AUTH_SITE_URL", "https://app.example.com");
  vi.stubEnv("ADMIN_SITE_URL", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("VERCEL_URL", "");
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
  vi.stubEnv("CODESPACES", "");
  vi.stubEnv("CODESPACE_NAME", "");
  vi.stubEnv("CODESPACE_PORT", "");
  vi.stubEnv("DEV_ALLOWED_ORIGINS", "");
  mocks.auth.getSession.mockReset().mockResolvedValue({ data: { session: activeSession }, error: null });
  mocks.auth.getUser.mockReset().mockResolvedValue({ data: { user }, error: null });
  mocks.auth.refreshSession.mockReset().mockResolvedValue({ data: { session: activeSession }, error: null });
  mocks.auth.signInWithPassword.mockReset().mockResolvedValue({ data: { user }, error: null });
  mocks.auth.signOut.mockReset().mockResolvedValue({ error: null });
  mocks.auth.verifyOtp.mockReset().mockResolvedValue({ data: { user }, error: null });
  mocks.auth.updateUser.mockReset().mockResolvedValue({ data: { user }, error: null });
  mocks.auth.signUp.mockReset().mockResolvedValue({ data: { user: null, session: null }, error: null });
  mocks.auth.resend.mockReset().mockResolvedValue({ data: {}, error: null });
  mocks.auth.mfa.listFactors.mockReset().mockResolvedValue({ data: { all: [], totp: [], phone: [] }, error: null });
  mocks.auth.mfa.enroll.mockReset().mockResolvedValue({ data: { id: "factor-1", friendly_name: "Authenticator", totp: { qr_code: "data:image/svg+xml;utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E", secret: "setup-secret", uri: "otpauth://totp/example" } }, error: null });
  mocks.auth.mfa.challenge.mockReset().mockResolvedValue({ data: { id: "challenge-1" }, error: null });
  mocks.auth.mfa.verify.mockReset().mockResolvedValue({ data: {}, error: null });
  mocks.auth.mfa.unenroll.mockReset().mockResolvedValue({ data: {}, error: null });
  mocks.from.mockReset().mockReturnValue({ select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [], error: null }) });
  mocks.rpc.mockReset().mockImplementation((name: string) => Promise.resolve(name === "current_mfa_access_state"
    ? { data: noMfa, error: null }
    : { data: { ok: true, provisioned: false }, error: null }));
  mocks.createServerClient.mockReset().mockReturnValue({ auth: mocks.auth, rpc: mocks.rpc, from: mocks.from });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Vercel-managed Supabase sessions", () => {
  const registration = {
    businessName: "Example Business", legalName: "", fullName: "Example User",
    email: "USER@example.com", password: "Example-Pass1", passwordConfirmation: "Example-Pass1", captchaToken: "captcha-token",
  };

  it("normalizes registration details and rejects invalid fields", () => {
    expect(parseRegistration({ ...registration, businessName: "  Example  Business  " })).toEqual({
      ok: true, value: { email: "user@example.com", password: "Example-Pass1", businessName: "Example Business", legalName: null, fullName: "Example User", captchaToken: "captcha-token" },
    });
    for (const invalid of [{ businessName: "x" }, { fullName: "x" }, { legalName: "x".repeat(201) }, { email: "invalid" }, { password: "short" }, { passwordConfirmation: "Different-Pass1" }]) {
      expect(parseRegistration({ ...registration, ...invalid }).ok).toBe(false);
    }
  });

  it("enforces each password rule with a specific message", () => {
    const check = (password: string) => parseRegistration({ ...registration, password, passwordConfirmation: password });
    const base = "Abcdefgh1!";
    expect(check("Abcdefghi1!")).toEqual({ ok: false, error: "Password must be between 12 and 128 characters long." }); // 11
    expect(check("Abcdefghij1!").ok).toBe(true); // 12
    expect(check(base + "a".repeat(118)).ok).toBe(true); // 128
    expect(check(base + "a".repeat(119)).ok).toBe(false); // 129
    expect(check("ABCDEFGHIJ1!")).toEqual({ ok: false, error: "Password must include a lowercase letter (a-z)." });
    expect(check("abcdefghij1!")).toEqual({ ok: false, error: "Password must include an uppercase letter (A-Z)." });
    expect(check("Abcdefghijk!")).toEqual({ ok: false, error: "Password must include a number (0-9)." });
    const noSpecial = check("Abcdefghijk1");
    expect(noSpecial.ok === false && noSpecial.error).toMatch(/special character/);
    for (const special of "!@#$%^&*()_+-=[]{};':\"\\|<>?,./`~") expect(check(`Abcdefghij1${special}`).ok).toBe(true);
    expect(check("Abcdefghij1 ").ok).toBe(false); // space is not in the allowed set
    expect(parseRegistration({ ...registration, passwordConfirmation: "Different-Pass1" })).toEqual({ ok: false, error: "Passwords do not match." });
  });

  it("maps Auth weak-password rejections to the requirements message, not duplicates", async () => {
    mocks.auth.signUp.mockResolvedValueOnce({ data: {}, error: { code: "weak_password", status: 422, message: "Password should contain at least one character of each: abc..." } });
    const weak = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration), weak.response);
    expect(weak.result.statusCode).toBe(400);
    expect(JSON.stringify(weak.result.body)).toMatch(/12 to 128 characters.*special character/);
    expect(JSON.stringify(weak.result.body)).not.toMatch(/abc\.\.\./);
    mocks.auth.signUp.mockResolvedValueOnce({ data: {}, error: { code: "user_already_exists", status: 422, message: "User already registered" } });
    const dup = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration), dup.response);
    expect(dup.result.statusCode).toBe(200);
    mocks.auth.signUp.mockResolvedValueOnce({ data: {}, error: { status: 400, message: "This email has a pending company invitation." } });
    const invite = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration), invite.response);
    expect(invite.result.statusCode).toBe(200);
  });

  it("requires CAPTCHA before any signup call", async () => {
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", { ...registration, captchaToken: "" }), response);
    expect(result.statusCode).toBe(400);
    expect(mocks.auth.signUp).not.toHaveBeenCalled();
  });

  it("passes CAPTCHA to Auth and ignores client tenant and role fields", async () => {
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", { ...registration, company_id: "attacker-tenant", role: "super_admin", tsflow_invitation_nonce: "attacker-nonce" }), response);
    expect(result.statusCode).toBe(200);
    expect(mocks.auth.signUp).toHaveBeenCalledWith({
      email: "user@example.com", password: "Example-Pass1", options: {
        captchaToken: "captcha-token", emailRedirectTo: "https://app.example.com/auth/confirm",
        data: { display_name: "Example User", business_name: "Example Business", legal_name: null, tsflow_signup_intent: "business_registration" },
      },
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("returns the same generic response for duplicates and invitation-trigger rejections", async () => {
    const success = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration), success.response);
    for (const message of ["User already registered", "This email has a pending company invitation."]) {
      mocks.auth.signUp.mockResolvedValueOnce({ data: null, error: { message, status: 400 } });
      const rejected = makeResponse();
      await authHandler(makeRequest("POST", "/api/auth/register", registration), rejected.response);
      expect(rejected.result.statusCode).toBe(200);
      expect(rejected.result.body).toEqual(success.result.body);
    }
  });

  it("reports server-side CAPTCHA rejection without claiming registration succeeded", async () => {
    mocks.auth.signUp.mockResolvedValueOnce({ data: null, error: { message: "CAPTCHA verification failed", status: 400 } });
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration), response);
    expect(result.statusCode).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it.each(["register", "resend-signup"])("diagnoses unexpected %s failures without exposing sensitive errors or claiming success", async (action) => {
    const diagnostic = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = { code: "unexpected_failure", status: 500, message: "private password token cookie CAPTCHA details" };
    if (action === "register") mocks.auth.signUp.mockResolvedValueOnce({ data: null, error });
    else mocks.auth.resend.mockResolvedValueOnce({ data: null, error });
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", `/api/auth/${action}`, registration), response);
    expect(result.statusCode).toBe(503);
    expect(result.body).not.toHaveProperty("ok");
    expect(diagnostic).toHaveBeenCalledWith({ action, event: "auth_rejected", code: "unexpected_failure", status: 500 });
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(error.message);
    expect(JSON.stringify(result.body)).not.toContain(error.message);
    diagnostic.mockRestore();
  });

  it("does not disguise a database trigger failure as a duplicate", async () => {
    mocks.auth.signUp.mockResolvedValueOnce({ data: null, error: { code: "unexpected_failure", status: 400, message: "Database error saving new user" } });
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration), response);
    expect(result.statusCode).toBe(503);
    expect(result.body).not.toHaveProperty("ok");
  });

  it("requires and forwards CAPTCHA for confirmation resend, without tenant or role inputs", async () => {
    const missing = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/resend-signup", { email: user.email }), missing.response);
    expect(missing.result.statusCode).toBe(400);
    expect(mocks.auth.resend).not.toHaveBeenCalled();
    const sent = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/resend-signup", { ...registration, company_id: "other", role: "super_admin" }), sent.response);
    expect(sent.result.statusCode).toBe(200);
    expect(mocks.auth.resend).toHaveBeenCalledExactlyOnceWith({ type: "signup", email: "user@example.com", options: { captchaToken: "captcha-token", emailRedirectTo: "https://app.example.com/auth/confirm" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("uses the same generic resend response for an already confirmed email", async () => {
    const success = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/resend-signup", registration), success.response);
    mocks.auth.resend.mockResolvedValueOnce({ data: null, error: { code: "email_exists", status: 400, message: "Email already confirmed" } });
    const duplicate = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/resend-signup", registration), duplicate.response);
    expect(duplicate.result.statusCode).toBe(200);
    expect(duplicate.result.body).toEqual(success.result.body);
  });

  it("permits only explicitly configured preview or local canonical origins", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AUTH_SITE_URL", "http://localhost:8080");
    expect(registrationOrigin()).toBe("http://localhost:8080");
    const local = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration, { host: "localhost:8080", origin: "http://localhost:8080" }), local.response);
    expect(local.result.statusCode).toBe(200);
    expect(mocks.auth.signUp.mock.calls[0][0].options.emailRedirectTo).toBe("http://localhost:8080/auth/confirm");
    vi.stubEnv("AUTH_SITE_URL", "https://preview.example.com");
    expect(registrationOrigin()).toBe("https://preview.example.com");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AUTH_SITE_URL", "http://localhost:8080");
    expect(() => registrationOrigin()).toThrow();
  });

  it.each(["resend-signup", "confirm-signup"])("rejects a header-injected origin for %s", async (action) => {
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", `/api/auth/${action}`, registration, { host: "attacker.example", origin: "https://attacker.example" }), response);
    expect(result.statusCode).toBe(403);
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });

  it("clears the confirmation session if provisioning fails", async () => {
    mocks.auth.verifyOtp.mockResolvedValueOnce({ data: { user: { ...user, email_confirmed_at: "2026-11-10T07:06:00Z" } }, error: null });
    mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === "current_mfa_access_state"
      ? { data: noMfa, error: null }
      : { data: null, error: { code: "P0001", message: "private db error" } }));
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/confirm-signup", { token_hash: "signup-token" }), response);
    expect(result.statusCode).toBe(409);
    expect(result.body).not.toHaveProperty("user");
    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
  });

  it("does not expose an incomplete self-service session on reload", async () => {
    mocks.auth.getUser.mockResolvedValueOnce({ data: { user: { ...user, user_metadata: { tsflow_signup_intent: "business_registration" } } }, error: null });
    const { response, result } = makeResponse();
    await authHandler(makeRequest("GET", "/api/auth/session"), response);
    expect(result.statusCode).toBe(409);
    expect(result.body).not.toHaveProperty("user");
    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
    expect(mocks.rpc).toHaveBeenCalledWith("current_mfa_access_state");
    expect(mocks.rpc).not.toHaveBeenCalledWith("complete_business_registration");
  });

  it("answers the super admin address only once the deployment names it", async () => {
    const reads = async (host: string) => {
      const { response, result } = makeResponse();
      await authHandler(makeRequest("GET", "/api/auth/session", undefined, { host, "sec-fetch-site": "same-origin" }), response);
      return result.statusCode;
    };
    const signIn = async (host: string, origin: string) => {
      const { response, result } = makeResponse();
      await authHandler(makeRequest("POST", "/api/auth/logout", {}, { host, origin }), response);
      return result.statusCode;
    };
    expect(await signIn("admin.example.com", "https://admin.example.com")).toBe(403);
    vi.stubEnv("ADMIN_SITE_URL", "https://admin.example.com");
    expect(await signIn("admin.example.com", "https://admin.example.com")).toBe(200);
    expect(await signIn("app.example.com", "https://app.example.com")).toBe(200);
    expect(await reads("admin.example.com")).toBe(200);
    // One address can never act for the other, and nothing else is let in.
    expect(await signIn("app.example.com", "https://admin.example.com")).toBe(403);
    expect(await signIn("admin.example.com", "https://app.example.com")).toBe(403);
    expect(await signIn("admin.example.com.attacker.example", "https://admin.example.com")).toBe(403);
    vi.stubEnv("ADMIN_SITE_URL", "http://admin.example.com");
    expect(await signIn("admin.example.com", "http://admin.example.com")).toBe(403);
  });

  it("rejects unconfigured or insecure canonical origins and header-injected redirects", async () => {
    vi.stubEnv("AUTH_SITE_URL", "");
    expect(() => registrationOrigin()).toThrow();
    vi.stubEnv("AUTH_SITE_URL", "http://app.example.com");
    expect(() => registrationOrigin()).toThrow();
    vi.stubEnv("AUTH_SITE_URL", "https://app.example.com");
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration, { host: "attacker.example", origin: "https://attacker.example" }), response);
    expect(result.statusCode).toBe(403);
    expect(mocks.auth.signUp).not.toHaveBeenCalled();
  });

  it("discards any premature signup session and never provisions on signup", async () => {
    mocks.auth.signUp.mockResolvedValueOnce({ data: { user, session: activeSession }, error: null });
    const { response } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/register", registration), response);
    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does not provision an unconfirmed email or invalid confirmation token", async () => {
    for (const verification of [{ data: { user }, error: null }, { data: { user: null }, error: { message: "expired" } }]) {
      mocks.auth.verifyOtp.mockResolvedValueOnce(verification);
      const { response, result } = makeResponse();
      await authHandler(makeRequest("POST", "/api/auth/confirm-signup", { token_hash: "signup-token" }), response);
      expect(result.statusCode).toBe(400);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("persists HttpOnly cookies on token verification and provisions using the same client without arguments", async () => {
    mocks.auth.verifyOtp.mockImplementation(async () => {
      setCookie(mocks.createServerClient.mock.calls[0][2]);
      return { data: { user: { ...user, email_confirmed_at: "2026-11-10T07:06:00Z" } }, error: null };
    });
    mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === "current_mfa_access_state"
      ? { data: noMfa, error: null }
      : { data: { ok: true, provisioned: true }, error: null }));
    const { response, headers, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/confirm-signup", { token_hash: "signup-token", company_id: "other", role: "super_admin" }), response);
    expect(result.statusCode).toBe(200);
    expect(mocks.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: "signup-token", type: "email" });
    expect(mocks.rpc).toHaveBeenCalledWith("complete_business_registration");
    expect(mocks.createServerClient).toHaveBeenCalledOnce();
    expect(headers.get("set-cookie")).toEqual(expect.arrayContaining([expect.stringContaining("HttpOnly"), expect.stringContaining("Secure")]));
    expect(JSON.stringify(result.body)).not.toContain("token");
  });

  it("blocks login when registration completion fails instead of silently granting access", async () => {
    mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === "current_mfa_access_state"
      ? { data: noMfa, error: null }
      : { data: null, error: { code: "P0001", message: "provisioning failed" } }));
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/login", { email: user.email, password: "Example-Pass1", captchaToken: "captcha-token" }), response);
    expect(result.statusCode).toBe(409);
    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
    expect(result.body).not.toHaveProperty("user");
  });

  it("tolerates only a missing pre-migration RPC for normal/invited accounts", async () => {
    mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === "current_mfa_access_state"
      ? { data: noMfa, error: null }
      : { data: null, error: { code: "PGRST202" } }));
    const normal = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/login", { email: user.email, password: "Example-Pass1", captchaToken: "captcha-token" }), normal.response);
    expect(normal.result.statusCode).toBe(200);
    mocks.auth.signInWithPassword.mockResolvedValueOnce({ data: { user: { ...user, user_metadata: { tsflow_signup_intent: "business_registration" } } }, error: null });
    const pending = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/login", { email: user.email, password: "Example-Pass1", captchaToken: "captcha-token" }), pending.response);
    expect(pending.result.statusCode).toBe(409);
  });

  it("sets Secure, HttpOnly, SameSite=Lax cookies on login and never returns tokens", async () => {
    mocks.auth.signInWithPassword.mockImplementation(async () => {
      setCookie(mocks.createServerClient.mock.calls[0][2]);
      return { data: { user }, error: null };
    });
    const req = makeRequest("POST", "/api/auth/login", {
      email: user.email,
      password: "Example-Pass1",
      captchaToken: "captcha-token",
    });
    const { response, headers, result } = makeResponse();

    await authHandler(req, response);

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({ user: { id: user.id, email: user.email, display_name: "Example User" }, mfa: noMfa });
    expect(JSON.stringify(result.body)).not.toContain("access_token");
    expect(JSON.stringify(result.body)).not.toContain("refresh_token");
    const cookies = headers.get("set-cookie");
    expect(cookies).toEqual(expect.arrayContaining([
      expect.stringContaining("HttpOnly"),
      expect.stringContaining("Secure"),
      expect.stringContaining("SameSite=Lax"),
      expect.stringContaining("Path=/"),
      expect.stringMatching(/^__Host-tsflow-auth-token/),
    ]));
    expect(mocks.auth.signInWithPassword).toHaveBeenCalledWith({
      email: user.email,
      password: "Example-Pass1",
      options: { captchaToken: "captcha-token" },
    });
  });

  it("returns the cookie session to the MFA gate without provisioning an unstepped-up registration", async () => {
    const requiredMfa = { enforcement_required: true, requires_mfa: true, has_verified_totp: false, aal: "aal1", aal2: false, session_active: true };
    mocks.auth.signInWithPassword.mockResolvedValueOnce({ data: { user: { ...user, user_metadata: { tsflow_signup_intent: "business_registration" } } }, error: null });
    mocks.rpc.mockImplementation((name: string) => Promise.resolve(name === "current_mfa_access_state"
      ? { data: requiredMfa, error: null }
      : { data: { ok: true, provisioned: true }, error: null }));
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/login", { email: user.email, password: "Example-Pass1", captchaToken: "captcha-token" }), response);
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ user: { id: user.id }, mfa: requiredMfa });
    expect(mocks.rpc).not.toHaveBeenCalledWith("complete_business_registration");
  });

  it("creates a TOTP enrollment challenge and returns the QR setup only to the authenticated session", async () => {
    const { response, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/mfa-enroll", { friendlyName: "Work phone" }), response);
    expect(result.statusCode).toBe(200);
    expect(result.body).toMatchObject({ factor: { id: "factor-1" }, qr_code: "data:image/svg+xml;utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E", secret: "setup-secret", challengeId: "challenge-1" });
    expect(mocks.auth.mfa.enroll).toHaveBeenCalledWith({ factorType: "totp", friendlyName: "Work phone" });
    expect(mocks.auth.mfa.challenge).toHaveBeenCalledWith({ factorId: "factor-1" });
  });

  it("rejects cross-origin state changes before creating an auth client", async () => {
    const req = makeRequest("POST", "/api/auth/login", {}, { origin: "https://attacker.example" });
    const { response, result } = makeResponse();

    await authHandler(req, response);

    expect(result.statusCode).toBe(403);
    expect(mocks.createServerClient).not.toHaveBeenCalled();
  });

  it("refreshes expiring sessions server-side and returns only the verified user", async () => {
    mocks.auth.getSession.mockResolvedValueOnce({
      data: { session: { ...activeSession, expires_at: 1 } },
      error: null,
    });
    mocks.auth.refreshSession.mockImplementation(async () => {
      setCookie(mocks.createServerClient.mock.calls[0][2]);
      return { data: { session: { ...activeSession, access_token: "refreshed-access-token" } }, error: null };
    });
    const req = makeRequest("GET", "/api/auth/session");
    const { response, headers, result } = makeResponse();

    await authHandler(req, response);

    expect(mocks.auth.refreshSession).toHaveBeenCalledOnce();
    expect(mocks.auth.getUser).toHaveBeenCalledWith("refreshed-access-token");
    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({ user: { id: user.id, email: user.email, display_name: "Example User" }, mfa: noMfa });
    expect(JSON.stringify(result.body)).not.toContain("refreshed-access-token");
    expect(headers.get("set-cookie")).toEqual(expect.arrayContaining([expect.stringContaining("HttpOnly")]));
  });

  it("treats a rejected refresh as an expired unauthenticated session", async () => {
    mocks.auth.getSession.mockResolvedValueOnce({
      data: { session: { ...activeSession, expires_at: 1 } },
      error: null,
    });
    mocks.auth.refreshSession.mockResolvedValueOnce({
      data: { session: null },
      error: { status: 400, message: "Refresh token expired" },
    });
    const { response, headers, result } = makeResponse();

    await authHandler(makeRequest("GET", "/api/auth/session", {}, {
      cookie: "__Host-tsflow-auth-token.0=stale0; __Host-tsflow-auth-token.1=stale1",
    }), response);

    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({ user: null, mfa: null });
    expect(mocks.auth.getUser).not.toHaveBeenCalled();
    const cleared = headers.get("set-cookie") as string[];
    expect(cleared).toEqual(expect.arrayContaining([
      expect.stringContaining("__Host-tsflow-auth-token.0="),
      expect.stringContaining("__Host-tsflow-auth-token.1="),
      expect.stringContaining("Max-Age=0"),
    ]));
  });

  it("clears every cookie chunk when Supabase rejects a revoked access token", async () => {
    mocks.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401, message: "Session revoked" } });
    const { response, headers, result } = makeResponse();
    await authHandler(makeRequest("GET", "/api/auth/session", {}, {
      cookie: "__Host-tsflow-auth-token.0=stale0; __Host-tsflow-auth-token.1=stale1",
    }), response);
    expect(result.body).toEqual({ user: null, mfa: null });
    const cleared = headers.get("set-cookie") as string[];
    expect(cleared).toEqual(expect.arrayContaining([
      expect.stringContaining("__Host-tsflow-auth-token.0="),
      expect.stringContaining("__Host-tsflow-auth-token.1="),
      expect.stringContaining("Max-Age=0"),
    ]));
  });

  it("revokes the Supabase session on logout and clears its cookie", async () => {
    mocks.auth.signOut.mockImplementation(async () => {
      mocks.createServerClient.mock.calls[0][2].cookies.setAll(
        [{ name: "__Host-tsflow-auth-token.0", value: "", options: { path: "/", maxAge: 0 } }],
        {},
      );
      return { error: null };
    });
    const { response, headers, result } = makeResponse();

    await authHandler(makeRequest("POST", "/api/auth/logout"), response);

    expect(mocks.auth.signOut).toHaveBeenCalledOnce();
    expect(result.body).toEqual({ ok: true });
    expect(headers.get("set-cookie")).toEqual(expect.arrayContaining([
      expect.stringContaining("HttpOnly"),
      expect.stringContaining("Max-Age=0"),
    ]));
  });

  it("clears the HttpOnly session cookie when the Auth session row was revoked", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { ...noMfa, session_active: false }, error: null });
    const { response, headers, result } = makeResponse();
    await authHandler(makeRequest("GET", "/api/auth/session", {}, {
      cookie: "__Host-tsflow-auth-token.0=stale0; __Host-tsflow-auth-token.1=stale1",
    }), response);
    expect(result.statusCode).toBe(401);
    expect(result.body).toMatchObject({ user: null, mfa: null, code: "session_revoked" });
    expect(headers.get("set-cookie")).toEqual(expect.arrayContaining([
      expect.stringContaining("__Host-tsflow-auth-token.0="),
      expect.stringContaining("__Host-tsflow-auth-token.1="),
      expect.stringContaining("Max-Age=0"),
    ]));
  });

  it("does not list factors or continue MFA actions for a revoked Auth session", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { ...noMfa, session_active: false }, error: null });
    const { response, headers, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/mfa-list", {}, {
      cookie: "__Host-tsflow-auth-token.0=stale0",
    }), response);
    expect(result.statusCode).toBe(401);
    expect(result.body).toMatchObject({ code: "session_revoked" });
    expect(mocks.auth.mfa.listFactors).not.toHaveBeenCalled();
    expect(headers.get("set-cookie")).toEqual(expect.arrayContaining([
      expect.stringContaining("__Host-tsflow-auth-token.0="),
      expect.stringContaining("Max-Age=0"),
    ]));
  });

  it("clears cookies when factor removal revokes the active session", async () => {
    const activeAal2 = { ...noMfa, requires_mfa: true, has_verified_totp: true, aal: "aal2", aal2: true };
    mocks.rpc.mockReset()
      .mockResolvedValueOnce({ data: activeAal2, error: null })
      .mockResolvedValueOnce({ data: activeAal2, error: null })
      .mockResolvedValueOnce({ data: { ...activeAal2, session_active: false }, error: null });
    mocks.auth.mfa.listFactors.mockResolvedValueOnce({ data: { all: [
      { id: "factor-1", factor_type: "totp", status: "verified", friendly_name: "Primary" },
    ] }, error: null });
    const { response, headers, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/mfa-unenroll", { factorId: "factor-1" }, {
      cookie: "__Host-tsflow-auth-token.0=auth-cookie",
    }), response);
    expect(mocks.auth.mfa.unenroll).toHaveBeenCalledWith({ factorId: "factor-1" });
    expect(result.statusCode).toBe(401);
    expect(result.body).toMatchObject({ code: "session_revoked" });
    expect(headers.get("set-cookie")).toEqual(expect.arrayContaining([
      expect.stringContaining("__Host-tsflow-auth-token.0="),
      expect.stringContaining("Max-Age=0"),
    ]));
  });

  it("treats already-revoked sessions as signed out and still clears their cookies", async () => {
    mocks.auth.signOut.mockResolvedValueOnce({ error: { status: 401, message: "Session already revoked" } });
    const { response, headers, result } = makeResponse();
    await authHandler(makeRequest("POST", "/api/auth/logout", {}, {
      cookie: "__Host-tsflow-auth-token.0=stale0; __Host-tsflow-auth-token.1=stale1",
    }), response);
    expect(result.statusCode).toBe(200);
    expect(result.body).toEqual({ ok: true });
    const cleared = headers.get("set-cookie") as string[];
    expect(cleared).toEqual(expect.arrayContaining([
      expect.stringContaining("__Host-tsflow-auth-token.0="),
      expect.stringContaining("__Host-tsflow-auth-token.1="),
      expect.stringContaining("Max-Age=0"),
    ]));
  });

  it("verifies invitation tokens only through the explicit server endpoint", async () => {
    mocks.auth.verifyOtp.mockImplementation(async () => {
      setCookie(mocks.createServerClient.mock.calls[0][2]);
      return { data: { user }, error: null };
    });
    const { response, result } = makeResponse();

    await authHandler(makeRequest("POST", "/api/auth/verify-invite", { token_hash: "invite-token" }), response);

    expect(mocks.auth.verifyOtp).toHaveBeenCalledWith({ token_hash: "invite-token", type: "invite" });
    expect(result.body).toEqual({ user: { id: user.id, email: user.email, display_name: "Example User" } });
  });

  it("blocks password changes without a validated invitation session", async () => {
    mocks.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    const { response, result } = makeResponse();

    await authHandler(makeRequest("POST", "/api/auth/update-password", { password: "a-secure-password" }), response);

    expect(result.statusCode).toBe(401);
    expect(mocks.auth.updateUser).not.toHaveBeenCalled();
  });

  it("updates the password only within the validated invitation session", async () => {
    const { response, result } = makeResponse();

    await authHandler(
      makeRequest("POST", "/api/auth/update-password", { password: "a-secure-password" }),
      response,
    );

    expect(mocks.auth.getUser).toHaveBeenCalledWith("user-access-token");
    expect(mocks.auth.updateUser).toHaveBeenCalledWith({ password: "a-secure-password" });
    expect(result.statusCode).toBe(200);
  });

  it("forwards the cookie-authenticated user token, not a browser bearer token, to Edge Functions", async () => {
    const upstreamResponse = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const fetchMock = vi.fn().mockResolvedValue(upstreamResponse);
    vi.stubGlobal("fetch", fetchMock);
    const req = makeRequest(
      "POST",
      "/api/supabase/functions/v1/tenant-admin",
      { action: "list", company_id: "company-target" },
      { authorization: "Bearer attacker-token" },
    );
    const { response, result } = makeResponse();

    await supabaseHandler(req, response);

    const [target, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(target.toString()).toBe("https://project.supabase.co/functions/v1/tenant-admin");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer user-access-token");
    expect(new Headers(init.headers).get("apikey")).toBe("publishable-key");
    expect(init.body).toBe(JSON.stringify({ action: "list", company_id: "company-target" }));
    expect(result.statusCode).toBe(200);
    expect([...new Headers(init.headers).values()].join(" ")).not.toContain("service_role");
  });

  it("accepts a canonical production Team request and forwards its authenticated session", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: true, members: [], invitations: [] }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    vi.stubGlobal("fetch", fetchMock);
    const { response, result } = makeResponse();

    await supabaseHandler(
      makeRequest("POST", "/api/supabase/functions/v1/tenant-admin", { action: "list", company_id: "company-a" }),
      response,
    );

    expect(result.statusCode).toBe(200);
    expect(mocks.auth.getUser).toHaveBeenCalledWith("user-access-token");
    const [, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer user-access-token");
  });

  it("accepts the exact Codespaces login and Team proxy origin only in development", async () => {
    const codespaceName = "cuddly-adventure-5gggj576v4xgf4gj7";
    const codespacesOrigin = `https://${codespaceName}-8081.app.github.dev`;
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CODESPACES", "true");
    vi.stubEnv("CODESPACE_NAME", codespaceName);
    vi.stubEnv("CODESPACE_PORT", "8081");

    const login = makeResponse();
    await authHandler(
      makeRequest("POST", "/api/auth/login", {
        email: "admin@example.test",
        password: "example-password",
        captchaToken: "example-captcha",
      }, {
        host: `${codespaceName}-8081.app.github.dev`,
        origin: codespacesOrigin,
      }),
      login.response,
    );
    expect(login.result.statusCode).toBe(200);
    expect(mocks.auth.signInWithPassword).toHaveBeenCalledOnce();

    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: true, members: [], invitations: [] }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    vi.stubGlobal("fetch", fetchMock);
    const teamRequest = makeResponse();
    await supabaseHandler(
      makeRequest("POST", "/api/supabase/functions/v1/tenant-admin", { action: "list", company_id: "company-a" }, {
        host: `${codespaceName}-8081.app.github.dev`,
        origin: codespacesOrigin,
      }),
      teamRequest.response,
    );
    expect(teamRequest.result.statusCode).toBe(200);
  });

  it("rejects a different Codespace name, public port, and invalid configured port", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CODESPACES", "true");
    vi.stubEnv("CODESPACE_NAME", "cuddly-adventure-5gggj576v4xgf4gj7");
    vi.stubEnv("CODESPACE_PORT", "8081");

    for (const host of [
      "other-codespace-8081.app.github.dev",
      "cuddly-adventure-5gggj576v4xgf4gj7-8080.app.github.dev",
    ]) {
      const { response, result } = makeResponse();
      await authHandler(
        makeRequest("POST", "/api/auth/login", {
          email: "admin@example.test",
          password: "example-password",
          captchaToken: "example-captcha",
        }, { host, origin: `https://${host}` }),
        response,
      );
      expect(result.statusCode).toBe(403);
    }

    vi.stubEnv("CODESPACE_PORT", "8081abc");
    const invalidPort = makeResponse();
    const validHost = "cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev";
    await authHandler(
      makeRequest("POST", "/api/auth/login", {
        email: "admin@example.test",
        password: "example-password",
        captchaToken: "example-captcha",
      }, { host: validHost, origin: `https://${validHost}` }),
      invalidPort.response,
    );
    expect(invalidPort.result.statusCode).toBe(403);
    expect(mocks.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("rejects Codespaces origins in production even when Codespaces runtime metadata is set", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("CODESPACES", "true");
    vi.stubEnv("CODESPACE_NAME", "cuddly-adventure-5gggj576v4xgf4gj7");
    vi.stubEnv("CODESPACE_PORT", "8081");
    const { response, result } = makeResponse();
    await authHandler(
      makeRequest("POST", "/api/auth/login", {
        email: "admin@example.test",
        password: "example-password",
        captchaToken: "example-captcha",
      }, {
        host: "cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
        origin: "https://cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
      }),
      response,
    );
    expect(result.statusCode).toBe(403);
    expect(mocks.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("accepts Codespaces forwarding only for the matching local API authority", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CODESPACES", "true");
    vi.stubEnv("CODESPACE_NAME", "cuddly-adventure-5gggj576v4xgf4gj7");
    vi.stubEnv("CODESPACE_PORT", "8081");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("[]", { status: 200 })));
    const { response, result } = makeResponse();

    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        host: "localhost:8081",
        origin: "https://cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
        "x-forwarded-host": "cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
        "x-forwarded-proto": "https",
      }),
      response,
    );
    expect(result.statusCode).toBe(200);

    const otherLocalPort = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        host: "localhost:8080",
        origin: "https://cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
        "x-forwarded-host": "cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
        "x-forwarded-proto": "https",
      }),
      otherLocalPort.response,
    );
    expect(otherLocalPort.result.statusCode).toBe(403);
  });

  it("accepts only the current Vercel preview origin, not the production origin", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_URL", "preview-abc.vercel.app");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 200 })));

    const preview = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        host: "preview-abc.vercel.app",
        origin: "https://preview-abc.vercel.app",
      }),
      preview.response,
    );
    expect(preview.result.statusCode).toBe(200);

    const production = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices"),
      production.response,
    );
    expect(production.result.statusCode).toBe(403);
  });

  it("accepts trusted Vercel forwarding only for a known deployment host", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_URL", "deployment-abc.vercel.app");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "app.example.com");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("[]", { status: 200 })));
    const { response, result } = makeResponse();

    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        host: "deployment-abc.vercel.app",
        origin: "https://app.example.com",
        "x-forwarded-host": "app.example.com",
        "x-forwarded-proto": "https",
      }),
      response,
    );

    expect(result.statusCode).toBe(200);
  });

  it("rejects untrusted forwarded headers and mismatched hosts", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const forwarded = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        "x-forwarded-host": "app.example.com",
        "x-forwarded-proto": "https",
      }),
      forwarded.response,
    );
    expect(forwarded.result.statusCode).toBe(403);

    const mismatch = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        host: "attacker.example",
        origin: "https://app.example.com",
      }),
      mismatch.response,
    );
    expect(mismatch.result.statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts local development only in development mode", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("[]", { status: 200 })));
    const local = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        host: "localhost:5173",
        origin: "http://localhost:5173",
      }),
      local.response,
    );
    expect(local.result.statusCode).toBe(200);

    vi.stubEnv("NODE_ENV", "production");
    const production = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        host: "localhost:5173",
        origin: "http://localhost:5173",
      }),
      production.response,
    );
    expect(production.result.statusCode).toBe(403);

    const missingProductionOrigin = makeResponse();
    const requestWithoutOrigin = makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
      host: "localhost:5173",
      "sec-fetch-site": "same-origin",
    });
    delete requestWithoutOrigin.headers.origin;
    await supabaseHandler(requestWithoutOrigin, missingProductionOrigin.response);
    expect(missingProductionOrigin.result.statusCode).toBe(403);
  });

  it("uses same-origin Fetch Metadata when Origin is absent, and rejects malformed origins", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("[]", { status: 200 })));
    const sameOrigin = makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
      "sec-fetch-site": "same-origin",
    });
    delete sameOrigin.headers.origin;
    const accepted = makeResponse();
    await supabaseHandler(sameOrigin, accepted.response);
    expect(accepted.result.statusCode).toBe(200);

    const malformed = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, { origin: "not-an-origin" }),
      malformed.response,
    );
    expect(malformed.result.statusCode).toBe(403);
  });

  it("keeps unauthenticated and non-admin Team requests unauthorized by the backend", async () => {
    mocks.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    const unauthenticated = makeResponse();
    await supabaseHandler(
      makeRequest("POST", "/api/supabase/functions/v1/tenant-admin", { action: "list", company_id: "company-a" }),
      unauthenticated.response,
    );
    expect(unauthenticated.result.statusCode).toBe(401);

    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: false, error: "Forbidden: active company administrator permission required" }),
      { status: 403, headers: { "content-type": "application/json" } },
    ));
    vi.stubGlobal("fetch", fetchMock);
    const staffRequest = makeResponse();
    await supabaseHandler(
      makeRequest("POST", "/api/supabase/functions/v1/tenant-admin", { action: "list", company_id: "company-a" }),
      staffRequest.response,
    );
    expect(staffRequest.result.statusCode).toBe(403);
  });

  it("does not add permissive CORS behavior for OPTIONS on the same-origin proxy", async () => {
    const { response, result } = makeResponse();
    await supabaseHandler(
      makeRequest("OPTIONS", "/api/supabase/functions/v1/tenant-admin", {}),
      response,
    );
    expect(result.statusCode).toBe(405);
    expect(result.getHeader("access-control-allow-origin")).toBeUndefined();
  });

  it.each(["GET", "HEAD"])("rejects %s requests to Edge Functions", async (method) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { response, result } = makeResponse();

    await supabaseHandler(
      makeRequest(method, "/api/supabase/functions/v1/nrs-credentials", {}, {
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      }),
      response,
    );

    expect(result.statusCode).toBe(405);
    expect(result.getHeader("allow")).toBe("POST");
    expect(mocks.createServerClient).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows same-origin PostgREST reads when browser Fetch Metadata is present", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("[]", { status: 200 })));
    const req = makeRequest("GET", "/api/supabase/rest/v1/invoices");
    delete req.headers.origin;
    req.headers["sec-fetch-site"] = "same-origin";
    const { response, result } = makeResponse();

    await supabaseHandler(req, response);

    expect(result.statusCode).toBe(200);
  });

  it("rejects cross-site read-only proxy requests and requests without browser origin metadata", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const crossSite = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      }),
      crossSite.response,
    );
    expect(crossSite.result.statusCode).toBe(403);

    const missingMetadataRequest = makeRequest("GET", "/api/supabase/rest/v1/invoices");
    delete missingMetadataRequest.headers.origin;
    const missingMetadata = makeResponse();
    await supabaseHandler(missingMetadataRequest, missingMetadata.response);
    expect(missingMetadata.result.statusCode).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects percent-encoded proxy paths before forwarding upstream", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { response, result } = makeResponse();

    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/%252e%252e/invoices"),
      response,
    );

    expect(result.statusCode).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves backend authorization failures instead of returning success-shaped responses", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ ok: false, error: "Forbidden" }),
      { status: 403, headers: { "content-type": "application/json" } },
    ));
    vi.stubGlobal("fetch", fetchMock);
    const { response, result } = makeResponse();

    await supabaseHandler(
      makeRequest("POST", "/api/supabase/functions/v1/tenant-admin", { action: "list" }),
      response,
    );

    expect(result.statusCode).toBe(403);
    expect(Buffer.from(result.body as Buffer).toString("utf8")).toContain("Forbidden");
  });

  it("rejects cross-origin proxy mutations and expired sessions", async () => {
    const csrfResponse = makeResponse();
    await supabaseHandler(
      makeRequest(
        "POST",
        "/api/supabase/functions/v1/tenant-admin",
        {},
        { origin: "https://attacker.example", "sec-fetch-site": "cross-site" },
      ),
      csrfResponse.response,
    );
    expect(csrfResponse.result.statusCode).toBe(403);

    mocks.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    const expiredResponse = makeResponse();
    await supabaseHandler(
      makeRequest("GET", "/api/supabase/rest/v1/invoices"),
      expiredResponse.response,
    );
    expect(expiredResponse.result.statusCode).toBe(401);
  });

  it("blocks all REST calls before forwarding when the session is still AAL1 and MFA is required", async () => {
    mocks.rpc.mockResolvedValue({ data: { enforcement_required: true, requires_mfa: true, has_verified_totp: false, aal: "aal1", aal2: false, session_active: true }, error: null });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { response, result } = makeResponse();
    await supabaseHandler(makeRequest("POST", "/api/supabase/rest/v1/rpc/atomic_update_invoice", { p_invoice_id: "invoice" }), response);
    expect(result.statusCode).toBe(403);
    expect(result.body).toMatchObject({ code: "mfa_required" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("blocks a revoked session at the REST proxy even when rollout is off", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...noMfa, session_active: false }, error: null });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { response, headers, result } = makeResponse();
    await supabaseHandler(makeRequest("GET", "/api/supabase/rest/v1/invoices", {}, {
      cookie: "__Host-tsflow-auth-token.0=stale0",
    }), response);
    expect(result.statusCode).toBe(401);
    expect(result.body).toMatchObject({ code: "session_revoked" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(headers.get("set-cookie")).toEqual(expect.arrayContaining([
      expect.stringContaining("__Host-tsflow-auth-token.0="),
      expect.stringContaining("Max-Age=0"),
    ]));
  });
});
