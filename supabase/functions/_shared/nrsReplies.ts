/**
 * Reads NRS replies about an invoice that was already sent. Anything that is not
 * plainly one of the documented answers is "unclear" or "unknown", and changes nothing.
 * https://einvoice.nrs.gov.ng/docs/errors
 */
type Json = Record<string, unknown>;

const object = (value: unknown): Json | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;

/** Everything NRS said in words, most specific first. */
export function nrsReplyText(body: unknown): string {
  const reply = object(body);
  const error = object(reply?.error);
  const parts = [error?.details, reply?.error, reply?.message, error?.public_message]
    .filter((part): part is string => typeof part === "string" && part.trim() !== "");
  return [...new Set(parts)].join(". ").slice(0, 1000);
}

/** A real NRS reference. Old practice invoices carry made-up ones such as NRS-16VBD. */
export const isNrsIrn = (irn: unknown): irn is string =>
  typeof irn === "string" && /^[A-Za-z0-9]+-[A-Za-z0-9]{8}-\d{8}$/.test(irn);

export const NRS_PAYMENT_STATES = ["PENDING", "PARTIAL", "PAID", "REJECTED"] as const;
export type NrsPaymentState = (typeof NRS_PAYMENT_STATES)[number];

export interface NrsCheckReply {
  outcome: "found" | "not_found" | "unclear";
  paymentStatus: NrsPaymentState | null;
  transmitted: boolean | null;
  delivered: boolean | null;
  message: string | null;
}

export function readCheckReply(httpStatus: number, body: unknown): NrsCheckReply {
  const message = nrsReplyText(body) || null;
  const data = object(object(body)?.data);
  const status = String(data?.payment_status ?? "").toUpperCase();
  const paymentStatus = NRS_PAYMENT_STATES.find((state) => state === status) ?? null;
  if (httpStatus === 200 && data && paymentStatus) {
    const flag = (value: unknown) => typeof value === "boolean" ? value : null;
    return { outcome: "found", paymentStatus, transmitted: flag(data.transmitted), delivered: flag(data.delivered), message: null };
  }
  // NRS also answers 404 for a wrong address, business or party, which proves nothing.
  const missing = httpStatus === 404 && object(body) && message
    && /(invoice|irn|record)[^.]*(not (be )?found|not exist)|no (matching )?(invoice|record)/i.test(message)
    && !/endpoint|route|path|url|business|entity|party/i.test(message);
  return { outcome: missing ? "not_found" : "unclear", paymentStatus: null, transmitted: null, delivered: null, message };
}

export function readPaymentReply(httpStatus: number, body: unknown): "confirmed" | "refused" | "unknown" {
  if (httpStatus >= 200 && httpStatus < 300) return object(object(body)?.data)?.ok === true ? "confirmed" : "unknown";
  if (httpStatus === 408 || httpStatus >= 500 || httpStatus < 400) return "unknown";
  // NRS words temporary failures as ordinary refusals.
  return /try again later|unable to complete this operation|temporar|timed? ?out/i.test(nrsReplyText(body)) ? "unknown" : "refused";
}

/** NRS answers 409 when it already holds the invoice, so this is never a plain rejection. */
export const nrsMayHoldInvoice = (httpStatus: number): boolean => httpStatus === 409;
