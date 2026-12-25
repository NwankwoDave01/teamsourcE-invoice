import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { ApiRequest } from "./vercel.js";
import { validateWebhookDeliveryDestination, type DnsLookupAllFn } from "./webhookSecurity.js";

export function createServiceClient(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
}

export const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");

export function bearerToken(req: ApiRequest): string | null {
  const header = req.headers.authorization;
  return header?.match(/^Bearer ([^\s]{1,512})$/)?.[1] ?? null;
}

export function secretsMatch(given: string | null, expected: string | undefined): boolean {
  if (!given || !expected || expected.length < 32) return false;
  return timingSafeEqual(Buffer.from(sha256Hex(given)), Buffer.from(sha256Hex(expected)));
}

/** Identifies a visitor for rate limiting without storing the address itself. */
export function clientKey(req: ApiRequest): string {
  // Vercel sets x-real-ip itself; x-forwarded-for can carry values the visitor chose.
  const ip = req.headers["x-real-ip"] ?? req.socket?.remoteAddress ?? "unknown";
  return createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").update(String(ip)).digest("hex").slice(0, 32);
}

export async function verifyTurnstile(token: unknown, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret || typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const response = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token }),
      signal: AbortSignal.timeout(8000),
    });
    const result = await response.json() as { success?: boolean };
    return response.ok && result.success === true;
  } catch {
    return false;
  }
}

export interface ClaimedDelivery {
  id: string;
  target_url: string;
  signing_secret: string;
  event_type: string;
  payload: unknown;
  attempts: number;
}

export function signWebhook(secret: string, timestamp: number, body: string): string {
  return `t=${timestamp},v1=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`;
}

export type WebhookTransport = (url: URL, address: string, headers: Record<string, string>, body: string) => Promise<number>;

/**
 * Connects to the exact address that was validated. Resolving again at connect time would let a
 * hostname pass the check and then point at an internal address. Redirects are never followed.
 */
export const pinnedHttpsPost: WebhookTransport = (url, address, headers, body) => new Promise((resolve, reject) => {
  const family = isIP(address);
  const req = httpsRequest(url, {
    method: "POST",
    headers: { ...headers, "Content-Length": String(Buffer.byteLength(body)) },
    lookup: (_host, options, callback) => {
      const done = callback as (error: null, address: unknown, family?: number) => void;
      if ((options as { all?: boolean }).all) done(null, [{ address, family }]);
      else done(null, address, family);
    },
    signal: AbortSignal.timeout(10_000),
  }, (res) => {
    res.destroy(); // Only the status matters; an endless response body must not hold the worker.
    resolve(res.statusCode ?? 0);
  });
  req.on("error", reject);
  req.end(body);
});

export async function deliverWebhook(
  delivery: ClaimedDelivery,
  transport: WebhookTransport = pinnedHttpsPost,
  lookupAll?: DnsLookupAllFn,
): Promise<{ status: number | null; error: string | null }> {
  const destination = await validateWebhookDeliveryDestination(delivery.target_url, lookupAll);
  if (destination.ok === false) return { status: null, error: destination.reason };

  const body = JSON.stringify({ id: delivery.id, ...(delivery.payload as Record<string, unknown>) });
  const timestamp = Math.floor(Date.now() / 1000);
  try {
    const status = await transport(new URL(destination.url), destination.resolvedAddresses[0], {
      "Content-Type": "application/json",
      "User-Agent": "TS-Flow-Webhooks/1.0",
      "X-TSFlow-Event": delivery.event_type,
      "X-TSFlow-Delivery": delivery.id,
      "X-TSFlow-Signature": signWebhook(delivery.signing_secret, timestamp, body),
    }, body);
    return { status, error: status >= 200 && status < 300 ? null : `Endpoint answered HTTP ${status}` };
  } catch (error) {
    return { status: null, error: error instanceof Error ? error.message : "Delivery failed" };
  }
}

export async function runWebhookBatch(
  service: SupabaseClient,
  transport?: WebhookTransport,
  lookupAll?: DnsLookupAllFn,
): Promise<{ claimed: number; succeeded: number }> {
  const { data, error } = await service.rpc("crm_claim_webhook_deliveries", { _limit: 20 });
  if (error) throw new Error("Could not claim webhook deliveries");
  const claimed = (data ?? []) as ClaimedDelivery[];
  const outcomes = await Promise.all(claimed.map(async (delivery) => {
    const result = await deliverWebhook(delivery, transport, lookupAll);
    const saved = await service.rpc("crm_complete_webhook_delivery", {
      _delivery_id: delivery.id, _attempt: delivery.attempts, _response_status: result.status, _error: result.error,
    });
    return !saved.error && saved.data === "succeeded";
  }));
  return { claimed: claimed.length, succeeded: outcomes.filter(Boolean).length };
}
