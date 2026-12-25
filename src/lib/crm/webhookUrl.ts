const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

const BLOCKED_SUFFIXES = [".local", ".internal", ".localhost", ".arpa", ".home.arpa"];

function parseIpv4Parts(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

export function isBlockedIpv4(ip: string): boolean {
  const p = parseIpv4Parts(ip);
  if (!p) return false;
  const [a, b] = p;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8 RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud IMDS
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 RFC1918
  if (a === 192 && b === 0 && p[2] === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && p[2] === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && p[2] === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && p[2] === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

export function isBlockedIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (!ip.includes(":")) return false;
  if (ip === "::" || ip === "::1") return true;

  // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  const v4MappedDotted = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4MappedDotted) {
    return isBlockedIpv4(v4MappedDotted[1]);
  }
  const v4MappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4MappedHex) {
    const hi = parseInt(v4MappedHex[1], 16);
    const lo = parseInt(v4MappedHex[2], 16);
    const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedIpv4(dotted);
  }

  // Expand first hextet to inspect prefix bits
  const firstGroup = ip.split(":")[0];
  const first = firstGroup ? parseInt(firstGroup, 16) : 0;
  // Only 2000::/3 is public. This excludes ULA, link-local, multicast, NAT64 (64:ff9b::/96)
  // and every spelling of loopback or IPv4-compatible addresses.
  if ((first & 0xe000) !== 0x2000) return true;
  if (first === 0x2002) return true; // 2002::/16 6to4 can embed a private IPv4 address
  const second = ip.split(":")[1] ? parseInt(ip.split(":")[1], 16) : 0;
  return first === 0x2001 && (second === 0 || second === 0xdb8); // Teredo, documentation
}

export function isBlockedIpAddress(ip: string): boolean {
  const cleaned = ip.trim().replace(/^\[|\]$/g, "");
  if (parseIpv4Parts(cleaned)) return isBlockedIpv4(cleaned);
  if (cleaned.includes(":")) return isBlockedIpv6(cleaned);
  return false;
}

export type WebhookUrlValidationResult =
  | { ok: true; url: URL; hostname: string }
  | { ok: false; reason: string };

export function validateWebhookTargetUrl(rawUrl: string): WebhookUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, reason: "Webhook URL is required." };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Webhook URL is not a valid URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Webhook URL must use the https:// protocol." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Webhook URL must not include embedded credentials." };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname) {
    return { ok: false, reason: "Webhook URL must include a valid hostname." };
  }
  if (BLOCKED_HOSTNAMES.has(hostname) || BLOCKED_SUFFIXES.some((s) => hostname.endsWith(s))) {
    return { ok: false, reason: "Webhook URL cannot target localhost or internal hostnames." };
  }

  // Reject non-dotted single-label hostnames (e.g. https://redis) unless it's an IP literal (which is checked below)
  const unbracketed = hostname.replace(/^\[|\]$/g, "");
  if (isBlockedIpAddress(unbracketed)) {
    return { ok: false, reason: "Webhook URL cannot target loopback, private, or link-local IP addresses." };
  }
  if (!unbracketed.includes(".") && !unbracketed.includes(":")) {
    return { ok: false, reason: "Webhook URL must use a public fully-qualified domain name." };
  }

  return { ok: true, url: parsed, hostname: unbracketed };
}
