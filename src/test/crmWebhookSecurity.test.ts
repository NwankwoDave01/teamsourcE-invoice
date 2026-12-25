import { describe, expect, it } from "vitest";
import { isBlockedIpAddress, validateWebhookTargetUrl } from "@/lib/crm/webhookUrl";
import { validateWebhookDeliveryDestination } from "../../api/_lib/webhookSecurity";

describe("CRM Webhook URL & Delivery-Time SSRF Protection", () => {
  it("accepts valid public HTTPS webhook URLs", () => {
    const res = validateWebhookTargetUrl("https://hooks.example.com/v1/crm-events");
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.hostname).toBe("hooks.example.com");
    }
  });

  it("rejects non-HTTPS schemes, embedded credentials, and internal/single-label hostnames", () => {
    expect(validateWebhookTargetUrl("http://hooks.example.com/webhook").ok).toBe(false);
    expect(validateWebhookTargetUrl("https://user:pass@hooks.example.com/webhook").ok).toBe(false);
    expect(validateWebhookTargetUrl("https://localhost:3000/webhook").ok).toBe(false);
    expect(validateWebhookTargetUrl("https://metadata.google.internal/computeMetadata/v1/").ok).toBe(false);
    expect(validateWebhookTargetUrl("https://service.local/hook").ok).toBe(false);
    expect(validateWebhookTargetUrl("https://redis/hook").ok).toBe(false);
  });

  it("blocks IPv4 and IPv6 private, loopback, link-local, CGNAT, ULA, and IPv4-mapped addresses", () => {
    const blockedIps = [
      "127.0.0.1",
      "10.0.0.5",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fc00::1",
      "fd12:3456:789a::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
      "::ffff:7f00:1",
      "0:0:0:0:0:0:0:1",
      "::7f00:1",
      "64:ff9b::7f00:1",
      "2002:7f00:1::",
      "2001::1",
      "2001:db8::1",
    ];
    for (const ip of blockedIps) {
      expect(isBlockedIpAddress(ip), `Expected ${ip} to be blocked`).toBe(true);
    }

    expect(isBlockedIpAddress("93.184.216.34")).toBe(false);
    expect(isBlockedIpAddress("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("blocks DNS-resolved private/loopback/IPv6-ULA addresses at delivery time", async () => {
    const blockedLookup = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.20.30.40", family: 4 },
    ];
    const res1 = await validateWebhookDeliveryDestination("https://rebind.example.com/hook", blockedLookup);
    expect(res1.ok).toBe(false);

    const blockedIpv6Lookup = async () => [{ address: "fd00::1234", family: 6 }];
    const res2 = await validateWebhookDeliveryDestination("https://ipv6-internal.example.com/hook", blockedIpv6Lookup);
    expect(res2.ok).toBe(false);

    const garbageLookup = async () => [{ address: "not-an-ip", family: 4 }];
    expect((await validateWebhookDeliveryDestination("https://hooks.example.com/hook", garbageLookup)).ok).toBe(false);

    const publicLookup = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "2606:2800:220:1:248:1893:25c8:1946", family: 6 },
    ];
    const res3 = await validateWebhookDeliveryDestination("https://hooks.example.com/hook", publicLookup);
    expect(res3.ok).toBe(true);
    if (res3.ok) {
      expect(res3.resolvedAddresses).toEqual(["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]);
    }
  });
});
