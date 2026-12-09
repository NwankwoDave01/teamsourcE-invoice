export const DEFAULT_NRS_SANDBOX_BASE_URL = "https://sandbox.einvoice.nrs.gov.ng";
export const LEGACY_NRS_SANDBOX_BASE_URL = "https://eivc-k6z6d.ondigitalocean.app";
export const DEFAULT_NRS_PRODUCTION_BASE_URL = "https://einvoice.nrs.gov.ng";

/** Exact, environment-scoped origins evidenced by the existing NRS integration. */
const APPROVED_NRS_HOSTS: Readonly<Record<"sandbox" | "production", ReadonlySet<string>>> = {
  sandbox: new Set(["sandbox.einvoice.nrs.gov.ng", "eivc-k6z6d.ondigitalocean.app"]),
  production: new Set(["einvoice.nrs.gov.ng"]),
};

const PRIVATE_OR_LOCAL_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd[0-9a-f]{2}:/i,
];

function isIpLiteral(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, "");
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(bare) || bare.includes(":");
}

export function isApprovedNrsHost(hostname: string, environment: string): boolean {
  const host = hostname.toLowerCase();
  if (!host || isIpLiteral(host)) return false;
  if (PRIVATE_OR_LOCAL_HOST_PATTERNS.some((pattern) => pattern.test(host))) {
    return false;
  }
  if (environment !== "sandbox" && environment !== "production") return false;
  return APPROVED_NRS_HOSTS[environment].has(host);
}

export function validateNrsBaseUrl(
  value: unknown,
  environment: string
): { ok: true; origin: string } | { ok: false; error: string } {
  if (environment !== "sandbox" && environment !== "production") {
    return { ok: false, error: "Invalid NRS environment. Must be sandbox or production." };
  }
  if (typeof value !== "string" || !value.trim()) {
    return { ok: false, error: `NRS ${environment} base URL is required.` };
  }

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return { ok: false, error: `NRS ${environment} base URL is not a valid URL.` };
  }

  if (url.protocol !== "https:") {
    return { ok: false, error: "NRS base URL must use HTTPS." };
  }
  if (url.username !== "" || url.password !== "") {
    return { ok: false, error: "NRS base URL must not contain embedded credentials." };
  }
  if (url.port !== "") {
    return { ok: false, error: "NRS base URL must not specify a custom port." };
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    return { ok: false, error: "NRS base URL must be a bare origin without path, query, or hash." };
  }
  if (!isApprovedNrsHost(url.hostname, environment)) {
    return {
      ok: false,
      error: `Host "${url.hostname}" is not an approved NRS ${environment} endpoint.`,
    };
  }

  return { ok: true, origin: url.origin };
}

export function resolveNrsBaseUrl(value: unknown, environment: string): string | null {
  const result = validateNrsBaseUrl(value, environment);
  return result.ok ? result.origin : null;
}
