import type { ApiHandler, ApiRequest } from "./_lib/vercel.js";
import {
  clearAuthSessionCookies,
  createAuthClient,
  getAuthenticatedSession,
  hasSameOrigin,
  methodNotAllowed,
  respondJson,
} from "./_lib/session.js";
import { getMfaAccessState } from "./_lib/mfa.js";

const allowedMethods = new Set(["GET", "HEAD", "POST", "PATCH", "PUT", "DELETE"]);

const allowedHeaders = [
  "accept",
  "content-type",
  "content-profile",
  "accept-profile",
  "prefer",
  "range",
  "if-match",
  "if-none-match",
  "x-client-info",
  "x-upsert",
];

export const config = { maxDuration: 60 };

function getTarget(req: ApiRequest, supabaseUrl: string): URL | null {
  const requestUrl = new URL(req.url ?? "/", `https://${req.headers.host ?? "localhost"}`);
  const rawPath = req.query.path ?? requestUrl.pathname.replace(/^\/api\/supabase\//, "");
  if (typeof rawPath !== "string" || !rawPath) return null;

  let resource: string;

  try {
    resource = decodeURIComponent(rawPath);
  } catch {
    return null;
  }

  if (
    resource.includes("\\") ||
    resource.split("/").some((part) => part === "." || part === "..") ||
    resource !== rawPath ||
    !/^(?:rest\/v1|functions\/v1)\/[A-Za-z0-9._~!$&'()*+,;=:@/-]+$/.test(resource)
  ) {
    return null;
  }

  const target = new URL(supabaseUrl);

  target.pathname = `${target.pathname.replace(/\/$/, "")}/${resource}`;

  // Preserve original Supabase query parameters, excluding the internal rewrite parameter.
  requestUrl.searchParams.delete("path");
  target.search = requestUrl.search;

  return target;
}

function requestPayload(req: ApiRequest): string | Buffer | undefined {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  if (typeof req.body === "string" || Buffer.isBuffer(req.body)) return req.body;
  if (req.body === undefined) return undefined;
  return JSON.stringify(req.body);
}

function isSameOriginBrowserRequest(req: ApiRequest): boolean {
  const origin = req.headers.origin;
  const fetchSiteHeader = req.headers["sec-fetch-site"];

  if (Array.isArray(fetchSiteHeader) && fetchSiteHeader.length !== 1) return false;

  const fetchSite = (
    Array.isArray(fetchSiteHeader) ? fetchSiteHeader[0] : fetchSiteHeader
  )?.toLowerCase();

  if (fetchSite !== undefined && fetchSite !== "same-origin") return false;

  if (origin !== undefined) {
    return typeof origin === "string" && hasSameOrigin(req);
  }

  return fetchSite === "same-origin" && hasSameOrigin(req);
}

// Node Buffers are valid fetch bodies at runtime; copy into a plain Uint8Array for DOM typings.
function toBodyInit(payload: string | Buffer | undefined): BodyInit | undefined {
  if (payload === undefined) return undefined;
  if (typeof payload === "string") return payload;
  return new Uint8Array(payload) as unknown as BodyInit;
}

const handler: ApiHandler = async (req, res) => {
  const method = req.method ?? "";

  if (!allowedMethods.has(method)) {
    methodNotAllowed(res, [...allowedMethods].join(", "));
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !publishableKey) {
    respondJson(res, 503, { error: "Supabase proxy is not configured" });
    return;
  }

  const target = getTarget(req, supabaseUrl);

  if (!target) {
    respondJson(res, 404, { error: "Supabase resource not found" });
    return;
  }

  const isEdgeFunction = target.pathname.includes("/functions/v1/");

  if (isEdgeFunction && method !== "POST") {
    methodNotAllowed(res, "POST");
    return;
  }

  if (!isSameOriginBrowserRequest(req)) {
    respondJson(res, 403, { error: "Cross-origin request rejected" });
    return;
  }

  try {
    const client = createAuthClient(req, res);
    const session = await getAuthenticatedSession(client, req, res);

    if (!session) {
      respondJson(res, 401, { error: "Authentication required" });
      return;
    }

    // RLS remains the database boundary, but SECURITY DEFINER RPCs can bypass
    // table policies. Enforce the same step-up at the authenticated REST proxy.
    if (!isEdgeFunction) {
      const mfa = await getMfaAccessState(client);
      if (!mfa.session_active) {
        clearAuthSessionCookies(req, res);
        respondJson(res, 401, { error: "Your session has ended. Sign in again.", code: "session_revoked" });
        return;
      }
      if (mfa.requires_mfa && !mfa.aal2) {
        respondJson(res, 403, { error: "Authenticator verification is required", code: "mfa_required" });
        return;
      }
    }

    const headers = new Headers();

    for (const name of allowedHeaders) {
      const value = req.headers[name];
      if (typeof value === "string") headers.set(name, value);
    }

    headers.set("apikey", publishableKey);
    headers.set("authorization", `Bearer ${session.accessToken}`);

    const upstream = await fetch(target, {
      method,
      headers,
      body: toBodyInit(requestPayload(req)),
      redirect: "manual",
    });

    for (const name of [
      "content-type",
      "content-range",
      "range-unit",
      "content-disposition",
      "etag",
    ]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }

    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    res.status(upstream.status);

    const payload = Buffer.from(await upstream.arrayBuffer());
    res.send(payload);
  } catch (error) {
    console.error("[supabase-proxy] Authenticated request failed", error);
    respondJson(res, 502, { error: "Authenticated Supabase request failed" });
  }
};

export default handler;
