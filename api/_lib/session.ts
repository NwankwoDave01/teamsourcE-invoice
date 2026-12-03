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

export function hasSameOrigin(req: ApiRequest): boolean {
  const originHeader = readSingleHeader(req.headers.origin);
  const hostHeader = readSingleHeader(req.headers.host);
  const parsedOrigin = originHeader ? parseOrigin(originHeader) : null;
  const normalizedHost = hostHeader ? normalizeAuthority(hostHeader) : null;
  const codespaces = codespacesDevelopmentConfig();
  const forwardedHost = readSingleHeader(req.headers["x-forwarded-host"]);
  const forwardedProtocol = readSingleHeader(req.headers["x-forwarded-proto"]);
  const fetchSiteHeader = readSingleHeader(req.headers["sec-fetch-site"]);
  const fetchSite = fetchSiteHeader?.toLowerCase();
  const secFetchSitePasses = fetchSiteHeader !== null &&
    (fetchSite === undefined || fetchSite === "same-origin");
  const diagnostic = (reason: string): false => {
    if (
      process.env.NODE_ENV === "development" &&
      process.env.VERCEL_ENV !== "production"
    ) {
      console.warn("[origin-guard] rejected", {
        originExists: req.headers.origin !== undefined,
        normalizedOrigin: parsedOrigin?.origin ?? null,
        hostExists: req.headers.host !== undefined,
        normalizedAuthority: normalizedHost,
        codespacesEnabled: process.env.CODESPACES === "true",
        codespaceNameExists: Boolean(process.env.CODESPACE_NAME),
        codespacePortExists: Boolean(process.env.CODESPACE_PORT),
        codespacesOriginMatches: Boolean(
          parsedOrigin && codespaces?.origin.origin === parsedOrigin.origin,
        ),
        forwardedHostExists: req.headers["x-forwarded-host"] !== undefined,
        forwardedProtocolExists: req.headers["x-forwarded-proto"] !== undefined,
        secFetchSitePasses,
        rejectionReason: reason,
      });
    }
    return false;
  };
  if (originHeader === null) return diagnostic("origin-header-missing-or-malformed");
  if (hostHeader === null || !hostHeader) return diagnostic("host-header-missing-or-malformed");

  const previewOrigin = vercelPreviewOrigin();
  const configuredOrigin = configuredSiteOrigin();
  const isVercelPreview = process.env.VERCEL === "1" && process.env.VERCEL_ENV === "preview";
  const expectedOrigin = isProduction()
    ? isVercelPreview ? previewOrigin : configuredOrigin
    : null;

  try {
    const requestOrigin = originHeader === undefined
      ? (isProduction() ? expectedOrigin : developmentOrigin(hostHeader))
      : parsedOrigin;
    if (!requestOrigin) return diagnostic("origin-unparseable-or-no-development-origin-configured");

    if (expectedOrigin) {
      if (requestOrigin.origin !== expectedOrigin.origin) {
        return diagnostic("origin-does-not-match-configured-deployment-origin");
      }
    } else if (!isAllowedDevelopmentOrigin(requestOrigin)) {
      return diagnostic("origin-not-allowed-by-development-policy");
    }

    if (originHeader === undefined) {
      if (fetchSite !== "same-origin") {
        return diagnostic("origin-missing-without-same-origin-fetch-metadata");
      }
    }

    const authorityFailure = trustedRequestAuthorityFailure(
      req,
      hostHeader,
      requestOrigin,
      forwardedHost,
      forwardedProtocol,
    );
    if (authorityFailure) return diagnostic(authorityFailure);

    if (!secFetchSitePasses) return diagnostic("fetch-site-is-not-same-origin");
    return true;
  } catch {
    return diagnostic("origin-validation-exception");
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

function configuredSiteOrigin(): URL | null {
  const configured = process.env.AUTH_SITE_URL;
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

function trustedRequestAuthorityFailure(
  req: ApiRequest,
  host: string,
  origin: URL,
  forwardedHost: string | undefined | null,
  forwardedProtocol: string | undefined | null,
): string | null {
  const normalizedHost = normalizeAuthority(host);
  if (!normalizedHost) return "host-authority-invalid";

  if (forwardedHost === null || forwardedProtocol === null) return "forwarded-header-malformed";

  const isVercel = process.env.VERCEL === "1";
  const codespaces = codespacesDevelopmentConfig();
  const isCodespaces = codespaces?.origin.origin === origin.origin;
  if (!isVercel && !isCodespaces && (forwardedHost !== undefined || forwardedProtocol !== undefined)) {
    return "forwarded-headers-not-from-known-infrastructure";
  }
  if (forwardedProtocol && `${forwardedProtocol.toLowerCase()}:` !== origin.protocol) {
    return "forwarded-protocol-does-not-match-origin";
  }

  const expectedHost = origin.host.toLowerCase();
  if (normalizedHost.toLowerCase() === expectedHost) {
    return forwardedHost === undefined || normalizeAuthority(forwardedHost)?.toLowerCase() === expectedHost
      ? null
      : "forwarded-host-does-not-match-origin";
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
      forwardedProtocol?.toLowerCase() === "https"
      ? null
      : "codespaces-local-authority-or-forwarded-headers-mismatch";
  }

  if (!isVercel || !forwardedHost || !forwardedProtocol) {
    return "request-authority-does-not-match-origin";
  }
  if (normalizeAuthority(forwardedHost)?.toLowerCase() !== expectedHost) {
    return "forwarded-host-does-not-match-origin";
  }

  const knownDeploymentHosts = [
    process.env.VERCEL_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
  ].flatMap((value) => value ? [normalizeAuthority(value)?.toLowerCase()] : []);
  return knownDeploymentHosts.includes(normalizedHost.toLowerCase())
    ? null
    : "host-is-not-a-known-vercel-deployment-host";
}

export async function getAuthenticatedSession(client: ReturnType<typeof createAuthClient>) {
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError) throw sessionError;
  let session = sessionData.session;
  if (!session) return null;

  if (session.expires_at && session.expires_at <= Math.floor(Date.now() / 1000) + 60) {
    const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
    if (refreshError || !refreshed.session) {
      if (refreshError && refreshError.status !== 400 && refreshError.status !== 401) throw refreshError;
      return null;
    }
    session = refreshed.session;
  }

  const { data: userData, error: userError } = await client.auth.getUser(session.access_token);
  if (userError || !userData.user) {
    if (userError && userError.status !== 401) throw userError;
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
