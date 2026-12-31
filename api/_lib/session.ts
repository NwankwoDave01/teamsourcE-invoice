import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { parse, serialize } from "cookie";
import type { ApiRequest, ApiResponse } from "./vercel.js";

const isProduction = () =>
  process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "production";

export function setPrivateResponseHeaders(res: ApiResponse) {
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("Vary", "Cookie, Origin");
}

export function createAuthClient(req: ApiRequest, res: ApiResponse) {
  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishableKey) {
    throw new Error("Server-only Supabase URL and publishable key are required");
  }

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax",
    path: "/",
  };
  const cookieName = isProduction() ? "__Host-tsflow-auth-token" : "tsflow-auth-token";

  return createServerClient(url, publishableKey, {
    auth: {
      autoRefreshToken: true,
      detectSessionInUrl: false,
      persistSession: true,
    },
    cookieOptions: { ...cookieOptions, name: cookieName },
    cookies: {
      getAll() {
        const requestCookies = req.cookies ?? parse(req.headers.cookie ?? "");
        return Object.entries(requestCookies).flatMap(([name, value]) =>
          typeof value === "string" ? [{ name, value }] : [],
        );
      },
      setAll(cookies, headers) {
        const existing = res.getHeader("Set-Cookie");
        const setCookies = Array.isArray(existing)
          ? existing.map(String)
          : existing
            ? [String(existing)]
            : [];
        for (const { name, value, options } of cookies) {
          setCookies.push(serialize(name, value, {
            ...options,
            httpOnly: true,
            secure: isProduction(),
            sameSite: "lax",
            path: "/",
            domain: undefined,
          }));
        }
        if (setCookies.length) res.setHeader("Set-Cookie", setCookies);
        for (const [name, value] of Object.entries(headers)) {
          res.setHeader(name, value);
        }
        setPrivateResponseHeaders(res);
      },
    },
  });
}

/**
 * Clear the host-only auth cookie and every SSR cookie chunk. This is needed
 * when Supabase has already revoked a session: remote sign-out can then fail,
 * but the browser must not keep presenting a known-invalid HttpOnly cookie.
 */
export function clearAuthSessionCookies(req: ApiRequest, res: ApiResponse) {
  const cookieName = isProduction() ? "__Host-tsflow-auth-token" : "tsflow-auth-token";
  const escapedName = cookieName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const chunkPattern = new RegExp(`^${escapedName}(?:\\.\\d+)?$`);
  const requestCookies = {
    ...parse(req.headers.cookie ?? ""),
    ...(req.cookies ?? {}),
  };
  const names = new Set(
    Object.keys(requestCookies).filter((name) => chunkPattern.test(name)),
  );
  // Also expire the unchunked form in case the request was truncated or the
  // stale cookie was not decoded by the framework.
  names.add(cookieName);

  const existing = res.getHeader("Set-Cookie");
  const setCookies = Array.isArray(existing)
    ? existing.map(String)
    : existing
      ? [String(existing)]
      : [];
  for (const name of names) {
    setCookies.push(serialize(name, "", {
      httpOnly: true,
      secure: isProduction(),
      sameSite: "lax",
      path: "/",
      domain: undefined,
      maxAge: 0,
      expires: new Date(0),
    }));
  }
  res.setHeader("Set-Cookie", setCookies);
  setPrivateResponseHeaders(res);
}

export function hasSameOrigin(req: ApiRequest): boolean {
  const originHeader = readSingleHeader(req.headers.origin);
  const hostHeader = readSingleHeader(req.headers.host);
  if (originHeader === null || hostHeader === null || !hostHeader) return false;

  const previewOrigin = vercelPreviewOrigin();
  const isVercelPreview = process.env.VERCEL === "1" && process.env.VERCEL_ENV === "preview";
  // The super admin dashboard has its own address. Both come from deployment settings, never from the request.
  const expectedOrigins = (isVercelPreview ? [previewOrigin] : [configuredOrigin("AUTH_SITE_URL"), configuredOrigin("ADMIN_SITE_URL")])
    .filter((origin): origin is URL => origin !== null);

  try {
    const requestOrigin = originHeader === undefined
      ? (isProduction() ? expectedOrigins.find((origin) => isTrustedRequestAuthority(req, hostHeader, origin)) : developmentOrigin(hostHeader))
      : parseOrigin(originHeader);
    if (!requestOrigin) return false;

    if (isProduction()) {
      if (!expectedOrigins.some((origin) => origin.origin === requestOrigin.origin)) return false;
    } else if (!isAllowedDevelopmentOrigin(requestOrigin)) {
      return false;
    }

    if (originHeader === undefined) {
      const fetchSiteHeader = readSingleHeader(req.headers["sec-fetch-site"]);
      if (fetchSiteHeader?.toLowerCase() !== "same-origin") return false;
    }

    if (!isTrustedRequestAuthority(req, hostHeader, requestOrigin)) return false;

    const fetchSiteHeader = readSingleHeader(req.headers["sec-fetch-site"]);
    if (fetchSiteHeader === null) return false;
    const fetchSite = fetchSiteHeader?.toLowerCase();
    return fetchSite === undefined || fetchSite === "same-origin";
  } catch {
    return false;
  }
}

function readSingleHeader(value: string | string[] | undefined): string | undefined | null {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) {
    if (value.length !== 1) return null;
    value = value[0];
  }
  const normalized = value.trim();
  return normalized && !normalized.includes(",") ? normalized : null;
}

function parseOrigin(value: string): URL | null {
  try {
    const url = new URL(value);
    if (
      url.origin !== value ||
      url.username ||
      url.password ||
      (url.protocol !== "https:" && url.protocol !== "http:")
    ) return null;
    return url;
  } catch {
    return null;
  }
}

function configuredOrigin(setting: "AUTH_SITE_URL" | "ADMIN_SITE_URL"): URL | null {
  const configured = process.env[setting];
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/" ||
      (isProduction() && url.protocol !== "https:")
    ) return null;
    return new URL(url.origin);
  } catch {
    return null;
  }
}

function vercelPreviewOrigin(): URL | null {
  if (process.env.VERCEL !== "1" || process.env.VERCEL_ENV !== "preview") return null;
  const deploymentHost = process.env.VERCEL_URL;
  if (!deploymentHost) return null;
  const normalizedHost = normalizeAuthority(deploymentHost);
  return normalizedHost ? new URL(`https://${normalizedHost}`) : null;
}

function normalizeAuthority(value: string): string | null {
  if (!value || value.includes(",") || /[\\/@?#]/.test(value)) return null;
  try {
    const url = new URL(`https://${value}`);
    return url.pathname === "/" && !url.username && !url.password ? url.host : null;
  } catch {
    return null;
  }
}

function isLocalDevelopmentOrigin(origin: URL): boolean {
  return origin.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
}

function codespacesDevelopmentOrigin(): URL | null {
  return codespacesDevelopmentConfig()?.origin ?? null;
}

function codespacesDevelopmentConfig(): { origin: URL; port: string } | null {
  if (isProduction() || process.env.CODESPACES !== "true") return null;
  const name = process.env.CODESPACE_NAME;
  const port = process.env.CODESPACE_PORT;
  if (
    !name ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name) ||
    !port ||
    !/^[1-9]\d{0,4}$/.test(port) ||
    Number(port) > 65535
  ) return null;
  return { origin: new URL(`https://${name}-${port}.app.github.dev`), port };
}

function isAllowedDevelopmentOrigin(origin: URL): boolean {
  if (isProduction()) return false;
  if (isLocalDevelopmentOrigin(origin)) return true;

  const allowedOrigins = [
    codespacesDevelopmentOrigin(),
    ...((process.env.DEV_ALLOWED_ORIGINS ?? "").split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .map(parseOrigin)),
  ];
  return allowedOrigins.some((allowed) => allowed?.origin === origin.origin);
}

function developmentOrigin(host: string): URL | null {
  const normalizedHost = normalizeAuthority(host);
  if (!normalizedHost) return null;

  const explicitlyAllowed = [
    codespacesDevelopmentOrigin(),
    ...((process.env.DEV_ALLOWED_ORIGINS ?? "").split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .map(parseOrigin)),
  ].find((origin) => origin?.host.toLowerCase() === normalizedHost.toLowerCase());
  if (explicitlyAllowed) return explicitlyAllowed;

  try {
    const origin = new URL(`http://${normalizedHost}`);
    return isAllowedDevelopmentOrigin(origin) ? origin : null;
  } catch {
    return null;
  }
}

function isTrustedRequestAuthority(req: ApiRequest, host: string, origin: URL): boolean {
  const normalizedHost = normalizeAuthority(host);
  if (!normalizedHost) return false;

  const forwardedHost = readSingleHeader(req.headers["x-forwarded-host"]);
  const forwardedProtocol = readSingleHeader(req.headers["x-forwarded-proto"]);
  if (forwardedHost === null || forwardedProtocol === null) return false;

  const isVercel = process.env.VERCEL === "1";
  const codespaces = codespacesDevelopmentConfig();
  const isCodespaces = codespaces?.origin.origin === origin.origin;
  if (!isVercel && !isCodespaces && (forwardedHost !== undefined || forwardedProtocol !== undefined)) {
    return false;
  }
  if (forwardedProtocol && `${forwardedProtocol.toLowerCase()}:` !== origin.protocol) {
    return false;
  }

  const expectedHost = origin.host.toLowerCase();
  if (normalizedHost.toLowerCase() === expectedHost) {
    return forwardedHost === undefined || normalizeAuthority(forwardedHost)?.toLowerCase() === expectedHost;
  }

  if (isCodespaces) {
    const localApiHost = [
      `localhost:${codespaces.port}`,
      `127.0.0.1:${codespaces.port}`,
      `[::1]:${codespaces.port}`,
    ];
    return localApiHost.includes(normalizedHost.toLowerCase()) &&
      forwardedHost !== undefined &&
      normalizeAuthority(forwardedHost)?.toLowerCase() === expectedHost &&
      forwardedProtocol?.toLowerCase() === "https";
  }

  if (!isVercel || !forwardedHost || !forwardedProtocol) return false;
  if (normalizeAuthority(forwardedHost)?.toLowerCase() !== expectedHost) return false;

  const knownDeploymentHosts = [
    process.env.VERCEL_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ].flatMap((value) => value ? [normalizeAuthority(value)?.toLowerCase()] : []);
  return knownDeploymentHosts.includes(normalizedHost.toLowerCase());
}

export async function getAuthenticatedSession(
  client: ReturnType<typeof createAuthClient>,
  req: ApiRequest,
  res: ApiResponse,
) {
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError) {
    if (sessionError.status === 400 || sessionError.status === 401) {
      clearAuthSessionCookies(req, res);
      return null;
    }
    throw sessionError;
  }
  let session = sessionData.session;
  if (!session) {
    const requestCookies = {
      ...parse(req.headers.cookie ?? ""),
      ...(req.cookies ?? {}),
    };
    if (Object.keys(requestCookies).some((name) => /^(?:__Host-tsflow-auth-token|tsflow-auth-token)(?:\.\d+)?$/.test(name))) {
      clearAuthSessionCookies(req, res);
    }
    return null;
  }

  if (session.expires_at && session.expires_at <= Math.floor(Date.now() / 1000) + 60) {
    const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
    if (refreshError || !refreshed.session) {
      if (refreshError && refreshError.status !== 400 && refreshError.status !== 401) throw refreshError;
      clearAuthSessionCookies(req, res);
      return null;
    }
    session = refreshed.session;
  }

  const { data: userData, error: userError } = await client.auth.getUser(session.access_token);
  if (userError || !userData.user) {
    if (userError && userError.status !== 401) throw userError;
    clearAuthSessionCookies(req, res);
    return null;
  }

  return { user: userData.user, accessToken: session.access_token };
}

export function respondJson(res: ApiResponse, status: number, body: unknown) {
  setPrivateResponseHeaders(res);
  res.status(status).json(body);
}

export function methodNotAllowed(res: ApiResponse, allowed: string) {
  res.setHeader("Allow", allowed);
  respondJson(res, 405, { error: "Method not allowed" });
}
