// Asks NRS about an invoice that was already sent, and tells NRS about its payments.
// It never validates or signs, so it cannot create a second invoice at NRS.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import forge from "npm:node-forge@1.3.1";
import QRCode from "npm:qrcode@1.5.4";
import { resolveNrsBaseUrl, resolveNrsEnvironment, sanitizeNrsResponse, taxpayerSecretScope } from "../_shared/nrsBaseUrl.ts";
import { isNrsIrn, nrsReplyText, readCheckReply, readPaymentReply } from "../_shared/nrsReplies.ts";
import { buildQrClearPayload, serializeQrClearPayload } from "../_shared/qrPayload.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

const headers = {
  "Access-Control-Allow-Origin": "https://e-invoicing.teamsource.net",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
  "Content-Type": "application/json",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
const refuse = (error: string, status: number, code?: string) => json({ ok: false, error, ...(code ? { code } : {}) }, status);

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function makeQr(irn: string, crypto: { certificate: string; public_key: string }) {
  const stored = crypto.public_key.trim();
  const pem = stored.includes("BEGIN PUBLIC KEY") ? stored
    : new TextDecoder().decode(Uint8Array.from(atob(stored.replace(/\s+/g, "")), (c) => c.charCodeAt(0)));
  const clear = serializeQrClearPayload(buildQrClearPayload(irn, crypto.certificate, Date.now() / 1000));
  const data = btoa(forge.pki.publicKeyFromPem(pem).encrypt(forge.util.encodeUtf8(clear), "RSAES-PKCS1-V1_5"));
  return { data, image: await QRCode.toDataURL(data, { errorCorrectionLevel: "M", margin: 1, width: 320 }) };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return refuse("Method not allowed", 405);

  try {
    const authorization = request.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return refuse("Unauthorized", 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authorization } } });
    const { data: { user }, error: userError } = await userClient.auth.getUser(authorization.slice(7));
    if (userError || !user) return refuse("Unauthorized", 401);
    const { data: mfa, error: mfaError } = await userClient.rpc("current_mfa_access_state");
    if (mfaError || !mfa || typeof mfa !== "object") return refuse("MFA authorization could not be confirmed", 503, "mfa_state_unavailable");
    if (mfa.session_active !== true) return refuse("Your session has ended. Sign in again.", 401, "session_revoked");
    if (mfa.requires_mfa === true && mfa.aal2 !== true) return refuse("Authenticator verification is required", 403, "mfa_required");

    const body = await request.json().catch(() => null);
    const invoiceId = typeof body?.invoice_id === "string" ? body.invoice_id : "";
    const action = body?.action;
    if (!invoiceId || (action !== "check" && action !== "payment")) return refuse("Choose an invoice and what to do with it.", 400);

    const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: invoice, error: invoiceError } = await db.from("invoices")
      .select("id,company_id,irn,status,submission_status,nrs_signed_at").eq("id", invoiceId).maybeSingle();
    if (invoiceError) return refuse("The invoice could not be loaded. Nothing was changed.", 500);
    const { data: allowed, error: allowedError } = invoice
      ? await db.rpc("can_manage_invoices", { _user_id: user.id, _company_id: invoice.company_id })
      : { data: false, error: null };
    if (!invoice || allowedError || allowed !== true) return refuse("Invoice not found or unavailable", 404);
    if (!isNrsIrn(invoice.irn)) return refuse("This invoice was never sent to NRS, so there is nothing to check.", 409, "NOT_SENT");
    const irn = invoice.irn;

    const [attempts, companyRead] = await Promise.all([
      db.from("nrs_submission_attempts").select("status,environment,started_at").eq("invoice_id", invoiceId),
      db.from("companies").select("nrs_environment,nrs_service_id,nrs_sandbox_base_url,nrs_production_base_url").eq("id", invoice.company_id).maybeSingle(),
    ]);
    const company = companyRead.data;
    if (attempts.error || !attempts.data || companyRead.error || !company) return refuse("The invoice could not be loaded. Nothing was changed.", 500);
    const signed = Boolean(invoice.nrs_signed_at) && ["Signed", "Confirmed"].includes(String(invoice.status));
    const sends = attempts.data as Array<{ status: string; environment: string; started_at: string }>;
    const unsettled = sends.filter((row) => row.status === "unknown" || row.status === "processing");
    if (!signed && !unsettled.length) return refuse("This invoice has no result to check.", 409, "NOTHING_TO_CHECK");
    if (action === "payment" && !signed) return refuse("Only an invoice signed by NRS can have its payment updated.", 409, "NOT_SIGNED");

    // Ask the NRS system the invoice was sent to, even if Settings has changed since.
    const sent = (signed ? sends.filter((row) => row.status === "succeeded") : unsettled)
      .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
    const environment = resolveNrsEnvironment(sent?.environment ?? company.nrs_environment);
    const baseUrl = environment && resolveNrsBaseUrl(environment === "production" ? company.nrs_production_base_url : company.nrs_sandbox_base_url, environment);
    if (!environment || !baseUrl) return refuse("The NRS connection is not set up. Check Settings, then NRS Integration.", 422);
    const { data: secretRows, error: secretError } = await db.rpc("nrs_read_taxpayer_secrets", taxpayerSecretScope(invoice.company_id, environment));
    const secret = Array.isArray(secretRows) ? secretRows[0] : secretRows;
    const apiKey = String(secret?.api_key ?? "").trim();
    const apiSecret = String(secret?.api_secret ?? "").trim();
    if (secretError || !apiKey || !apiSecret) return refuse("Your NRS keys are missing. Add them in Settings, then NRS Integration.", 422);
    const nrsHeaders = { Accept: "application/json", "Content-Type": "application/json", "x-api-key": apiKey, "x-api-secret": apiSecret };

    if (action === "payment") {
      const { data: update, error: claimError } = await db.rpc("nrs_claim_payment_update", {
        _invoice_id: invoiceId, _company_id: invoice.company_id, _environment: environment, _created_by: user.id,
      });
      // 23514 carries a message written for the person; anything else does not.
      if (claimError || !update) return refuse(claimError?.code === "23514" ? claimError.message : "The payment could not be prepared. Nothing was sent.", claimError?.code === "23514" ? 409 : 500);

      let result: "confirmed" | "refused" | "unknown" = "unknown";
      let httpStatus: number | null = null;
      let message: string | null = null;
      try {
        const response = await fetch(`${baseUrl}/api/v1/invoice/update/${irn}`, {
          method: "PATCH", headers: nrsHeaders, redirect: "error", signal: AbortSignal.timeout(20000),
          body: JSON.stringify(update.amount == null
            ? { payment_status: update.payment_status }
            : { payment_status: update.payment_status, amount: Number(update.amount) }),
        });
        httpStatus = response.status;
        const reply = sanitizeNrsResponse(await readBody(response), [apiKey, apiSecret]);
        result = readPaymentReply(response.status, reply);
        message = nrsReplyText(reply) || null;
      } catch { /* no answer: the result stays unknown */ }
      const { error: finishError } = await db.rpc("nrs_finish_payment_update", {
        _id: update.id, _status: result, _http_status: httpStatus, _message: message,
      });
      if (finishError) {
        console.error("NRS_PAYMENT_UPDATE_SAVE_FAILED", { invoice_id: invoiceId, code: finishError.code ?? "unknown" });
        return json({ ok: false, result: "unknown", error: "NRS was told, but its answer could not be saved. Check with NRS before trying again." }, 500);
      }
      return json({ ok: result === "confirmed", result, payment_status: update.payment_status, amount: update.amount, http_status: httpStatus, message });
    }

    let httpStatus = 0;
    let reply: unknown;
    try {
      const response = await fetch(`${baseUrl}/api/v1/invoice/confirm/${irn}`, {
        method: "GET", headers: nrsHeaders, redirect: "error", signal: AbortSignal.timeout(20000),
      });
      httpStatus = response.status;
      reply = sanitizeNrsResponse(await readBody(response), [apiKey, apiSecret]);
    } catch {
      return refuse("NRS could not be reached. Nothing was changed. Try again later.", 502, "NRS_UNREACHABLE");
    }
    const answer = readCheckReply(httpStatus, reply);
    // "Not found" only counts when we asked as the business that sent the invoice.
    const sameBusiness = irn.split("-")[1].toUpperCase() === String(company.nrs_service_id ?? "").trim().toUpperCase();
    const outcome = answer.outcome === "not_found" && !sameBusiness ? "unclear" : answer.outcome;

    let qr: { data: string; image: string } | null = null;
    if (outcome === "found" && !signed) {
      const { data: crypto } = await db.from("nrs_taxpayer_crypto").select("public_key,certificate")
        .eq("company_id", invoice.company_id).eq("environment", environment).eq("active", true).maybeSingle();
      try {
        if (crypto) qr = await makeQr(irn, crypto);
      } catch { console.error("NRS_CHECK_QR_FAILED", { invoice_id: invoiceId }); }
      if (!qr) return refuse("NRS has this invoice, but its QR code could not be made. Check your certificate in Settings, then check again.", 422, "QR_FAILED");
    }

    const { data: result, error: recordError } = await db.rpc("nrs_record_invoice_check", {
      _invoice_id: invoiceId, _company_id: invoice.company_id, _environment: environment, _irn: irn,
      _outcome: outcome, _http_status: httpStatus, _payment_status: answer.paymentStatus,
      _transmitted: answer.transmitted, _delivered: answer.delivered, _message: answer.message,
      _checked_by: user.id, _qr_code: qr?.image ?? null, _qr_code_data: qr?.data ?? null,
    });
    if (recordError) {
      console.error("NRS_CHECK_SAVE_FAILED", { invoice_id: invoiceId, code: recordError.code ?? "unknown" });
      return refuse("NRS answered, but the answer could not be saved. Nothing was changed. Try again.", 500);
    }
    return json({ ok: true, outcome, result, http_status: httpStatus, payment_status: answer.paymentStatus, message: answer.message });
  } catch {
    console.error("NRS_STATUS_UNHANDLED");
    return refuse("Something went wrong. Refresh the invoice, then try again.", 500);
  }
});
