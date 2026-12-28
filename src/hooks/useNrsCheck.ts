import { useQuery } from "@tanstack/react-query";
import { buildNrsPayload } from "@/lib/nrs/buildPayload";

const BEFORE_SENDING = new Set(["Draft", "In Review", "Approved", "Ready"]);

/**
 * What the sending function would refuse this invoice for. Always read again when the
 * page opens, because the answer also depends on the customer and company records.
 */
export function useNrsCheck(invoice: { id: string; status: string; updated_at?: string | null } | null | undefined) {
  return useQuery({
    queryKey: ["nrs-check", invoice?.id, invoice?.status, invoice?.updated_at],
    enabled: Boolean(invoice && BEFORE_SENDING.has(invoice.status)),
    queryFn: async () => (await buildNrsPayload(invoice!.id)).issues,
    staleTime: 0,
  });
}
