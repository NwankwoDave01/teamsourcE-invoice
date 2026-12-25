import dns from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedIpAddress, validateWebhookTargetUrl } from "../../src/lib/crm/webhookUrl.js";

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsLookupAllFn = (
  hostname: string,
  options: { all: true; verbatim?: boolean },
) => Promise<DnsLookupAddress[]>;

export type WebhookDeliveryValidationResult =
  | { ok: true; url: string; hostname: string; resolvedAddresses: string[] }
  | { ok: false; reason: string };

/**
 * Validates a webhook destination at delivery time:
 * 1. Parses and validates the URL structure (HTTPS, no credentials, no blocked hostnames/IPs).
 * 2. Resolves DNS A/AAAA records and rejects if any resolved IPv4 or IPv6 address
 *    belongs to loopback, RFC1918, link-local/IMDS, CGNAT, ULA, or multicast ranges.
 */
export async function validateWebhookDeliveryDestination(
  rawUrl: string,
  lookupAll: DnsLookupAllFn = (host, opts) => dns.lookup(host, opts),
): Promise<WebhookDeliveryValidationResult> {
  const parsed = validateWebhookTargetUrl(rawUrl);
  if (!parsed.ok) return { ok: false, reason: (parsed as { ok: false; reason: string }).reason };

  let records: DnsLookupAddress[];
  try {
    records = await lookupAll(parsed.hostname, { all: true, verbatim: true });
  } catch (err) {
    return {
      ok: false,
      reason: `DNS resolution failed for webhook host "${parsed.hostname}": ${err instanceof Error ? err.message : "unknown error"}`,
    };
  }

  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, reason: `Webhook host "${parsed.hostname}" did not resolve to any IP addresses.` };
  }

  const resolvedAddresses: string[] = [];
  for (const rec of records) {
    if (!rec?.address || !isIP(rec.address) || isBlockedIpAddress(rec.address)) {
      return {
        ok: false,
        reason: `Webhook destination "${parsed.hostname}" resolved to a blocked private/internal IP address (${rec?.address ?? "unknown"}).`,
      };
    }
    resolvedAddresses.push(rec.address);
  }

  return {
    ok: true,
    url: parsed.url.toString(),
    hostname: parsed.hostname,
    resolvedAddresses,
  };
}
