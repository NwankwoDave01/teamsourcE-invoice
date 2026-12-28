import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import forge from "npm:node-forge@1.3.1";
import QRCode from "npm:qrcode@1.5.4";
import { resolveNrsBaseUrl, resolveNrsEnvironment, sanitizeNrsResponse, taxpayerSecretScope } from "../_shared/nrsBaseUrl.ts";
import { mapNrsInvoicePayload } from "../_shared/nrsMap.ts";
import type { NrsPlace } from "../_shared/nrsLocation.ts";
import { nrsMayHoldInvoice } from "../_shared/nrsReplies.ts";
import { nrsSubmissionGate } from "../_shared/nrsSubmissionGate.ts";
import { validateForNrsStrict } from "../_shared/strictValidators.ts";

const cors = {
  "Access-Control-Allow-Origin": "https://e-invoicing.teamsource.net",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
  "Content-Type": "application/json",
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: cors,
  });

/**
 * NRS IRN:
 *
 * Invoice Number + Service ID + YYYYMMDD
 *
 * The invoice-number component supplied to the IRN
 * must be alphanumeric.
 */
function toNrsInvoiceReference(number: unknown) {
  const normalized = String(number ?? "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase();

  if (!normalized) {
    throw new Error(
      "Invoice number must contain at least one letter or number for NRS IRN generation",
    );
  }

  return normalized;
}

function strictIrn(
  number: string,
  serviceId: string,
  date: string,
) {
  const invoiceReference =
    toNrsInvoiceReference(number);

  const normalizedServiceId =
    String(serviceId ?? "").trim();

  if (
    !/^[A-Za-z0-9]{8}$/.test(
      normalizedServiceId,
    )
  ) {
    throw new Error(
      "NRS Service ID must be exactly 8 alphanumeric characters",
    );
  }

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date)
  ) {
    throw new Error(
      "Issue date must be YYYY-MM-DD",
    );
  }

  return `${invoiceReference}-${normalizedServiceId.toUpperCase()}-${date.replaceAll(
    "-",
    "",
  )}`;
}

async function readBody(
  response: Response,
) {
  const text =
    await response.text();

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return {
      message: text,
    };
  }
}

function getMessage(
  response: unknown,
  fallback: string,
) {
  const responseRecord = response && typeof response === "object" && !Array.isArray(response)
    ? response as Record<string, unknown>
    : null;
  if (
    typeof responseRecord?.message ===
    "string"
  ) {
    return responseRecord.message;
  }

  const errorRecord = responseRecord?.error && typeof responseRecord.error === "object" && !Array.isArray(responseRecord.error)
    ? responseRecord.error as Record<string, unknown>
    : null;
  if (
    typeof errorRecord?.public_message ===
    "string"
  ) {
    return errorRecord.public_message;
  }

  return fallback;
}

function publicPem(
  value: string,
) {
  const normalized =
    value.trim();

  if (
    normalized.includes(
      "BEGIN PUBLIC KEY",
    )
  ) {
    return normalized;
  }

  try {
    return new TextDecoder().decode(
      Uint8Array.from(
        atob(normalized),
        (character) =>
          character.charCodeAt(0),
      ),
    );
  } catch {
    throw new Error(
      "Stored taxpayer public key is not valid PEM/Base64 data",
    );
  }
}

async function generateQr(
  irn: string,
  crypto: { certificate: string; public_key: string },
) {
  const timestamp =
    Math.floor(
      Date.now() / 1000,
    );

  const clearText =
    JSON.stringify({
      irn: `${irn}.${timestamp}`,
      certificate:
        crypto.certificate,
    });

  const publicKey =
    forge.pki.publicKeyFromPem(
      publicPem(
        crypto.public_key,
      ),
    );

  const encrypted =
    publicKey.encrypt(
      forge.util.encodeUtf8(
        clearText,
      ),
      "RSAES-PKCS1-V1_5",
    );

  const encoded =
    btoa(
      encrypted,
    );

  const qr =
    await QRCode.toDataURL(
      encoded,
      {
        errorCorrectionLevel:
          "M",
        margin: 1,
        width: 320,
      },
    );

  return {
    data: encoded,
    qr,
  };
}

Deno.serve(async (request) => {
  if (
    request.method ===
    "OPTIONS"
  ) {
    return new Response("ok", {
      headers: cors,
    });
  }

  let stage = "start";
  let adminDb: ReturnType<typeof createClient> | null = null;
  let attemptId: string | null = null;
  let activeInvoiceId: string | null = null;
  let signingStarted = false;
  // Set once this request has marked the invoice as pending, so a failure before
  // signing can put it back instead of leaving it stuck.
  let undoPending: (() => Promise<void>) | null = null;

  try {
    /* -----------------------------------------------
       1. Authenticate application user
    ------------------------------------------------ */

    stage = "authenticate";

    const authorization =
      request.headers.get(
        "Authorization",
      ) ?? "";

    if (
      !authorization.startsWith(
        "Bearer ",
      )
    ) {
      return json(
        {
          ok: false,
          stage,
          error:
            "Unauthorized",
        },
        401,
      );
    }

    const userClient =
      createClient(
        Deno.env.get(
          "SUPABASE_URL",
        )!,
        Deno.env.get(
          "SUPABASE_ANON_KEY",
        )!,
        {
          global: {
            headers: {
              Authorization:
                authorization,
            },
          },
        },
      );

    const {
      data: {
        user,
      },
      error:
        userError,
    } =
      await userClient.auth.getUser(
        authorization.slice(7),
      );

    if (
      userError ||
      !user
    ) {
      return json(
        {
          ok: false,
          stage,
          error:
            "Unauthorized",
        },
        401,
      );
    }

    const { data: mfaState, error: mfaError } = await userClient.rpc("current_mfa_access_state");
    if (mfaError || !mfaState || typeof mfaState !== "object") return json({ ok: false, stage: "authorization", error: "MFA authorization could not be confirmed", code: "mfa_state_unavailable" }, 503);
    if (mfaState.session_active !== true) return json({ ok: false, stage: "authorization", error: "Your session has ended. Sign in again.", code: "session_revoked" }, 401);
    if (mfaState.requires_mfa === true && mfaState.aal2 !== true) return json({ ok: false, stage: "authorization", error: "Authenticator verification is required", code: "mfa_required" }, 403);

    /* -----------------------------------------------
       2. Server-side service role
    ------------------------------------------------ */

    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    adminDb = db;

    const body =
      await request
        .json()
        .catch(() => ({}));

    const invoiceId =
      body.invoice_id;
    activeInvoiceId = invoiceId ? String(invoiceId) : null;

    if (!invoiceId) {
      return json(
        {
          ok: false,
          stage: "input",
          error:
            "invoice_id is required",
        },
        400,
      );
    }

    /* -----------------------------------------------
       3. Load invoice
    ------------------------------------------------ */

    stage =
      "load_invoice";

    const {
      data: invoice,
      error:
        invoiceError,
    } =
      await db
        .from("invoices")
        .select("*")
        .eq("id", invoiceId)
        .maybeSingle();

    if (invoiceError) {
      throw invoiceError;
    }

    if (!invoice) {
      return json(
        {
          ok: false,
          stage: "authorize_invoice",
          error: "Invoice not found or unavailable",
        },
        404,
      );
    }

    /* -----------------------------------------------
       4. Authorize company
    ------------------------------------------------ */

    stage =
      "authorize_company";

    const {
      data: allowed,
      error:
        authorizationError,
    } =
      await db.rpc(
        "can_manage_invoices",
        {
          _user_id:
            user.id,

          _company_id:
            invoice.company_id,
        },
      );

    if (
      authorizationError
    ) {
      console.error("NRS_SUBMIT_INVOICE_AUTHORIZATION_CHECK_FAILED", {
        error_code: authorizationError.code ?? "unknown",
      });
      return json(
        {
          ok: false,
          stage: "authorize_invoice",
          error: "Invoice not found or unavailable",
        },
        404,
      );
    }

    if (!allowed) {
      return json(
        {
          ok: false,
          stage: "authorize_invoice",
          error: "Invoice not found or unavailable",
        },
        404,
      );
    }

    /* -----------------------------------------------
       4b. Refuse before any check that could change the invoice
    ------------------------------------------------ */

    stage = "submission_state";

    const { data: priorAttempts, error: priorAttemptsError } = await db
      .from("nrs_submission_attempts")
      .select("status")
      .eq("invoice_id", invoiceId);
    if (priorAttemptsError || !priorAttempts) {
      return json({ ok: false, stage, error: "Submission history could not be checked. Nothing was sent.", retry_safe: true }, 500);
    }
    const refusal = nrsSubmissionGate(invoice, priorAttempts.map((attempt) => String(attempt.status)));
    if (refusal) return json({ ok: false, stage, ...refusal.body }, refusal.http);

    /* -----------------------------------------------
       5. Load invoice context
    ------------------------------------------------ */

    stage =
      "load_invoice_context";

    const [
      {
        data: lines,
        error: linesError,
      },
      {
        data: company,
        error: companyError,
      },
      {
        data: customer,
        error: customerError,
      },
      {
        data: original,
        error: originalError,
      },
      {
        data: placeRows,
        error: placesError,
      },
    ] =
      await Promise.all([
        db
          .from(
            "invoice_lines",
          )
          .select("*")
          .eq(
            "invoice_id",
            invoiceId,
          )
          .order(
            "position",
          ),

        db
          .from("companies")
          .select("*")
          .eq(
            "id",
            invoice.company_id,
          )
          .maybeSingle(),

        invoice.customer_id
          ? db
              .from(
                "customers",
              )
              .select("*")
              .eq(
                "id",
                invoice.customer_id,
              )
              .maybeSingle()
          : Promise.resolve({
              data: null,
              error: null,
            }),

        // The signed invoice a credit or debit note corrects.
        invoice.original_invoice_id
          ? db.from("invoices").select("*")
              .eq("id", invoice.original_invoice_id)
              .eq("company_id", invoice.company_id)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),

        db.from("nrs_master_data")
          .select("resource_type,code,label,metadata")
          .in("resource_type", ["states", "lgas"]),
      ]);

    // A failed read is not the same as missing details: never refuse because of it.
    if (linesError || companyError || customerError || originalError || placesError) {
      return json({ ok: false, stage, error: "Invoice details could not be loaded. Nothing was sent.", retry_safe: true }, 500);
    }

    const places = (placeRows ?? []) as Array<NrsPlace & { resource_type: string }>;

    // Compared again after the attempt is claimed, when the details are locked.
    const checkedContent = JSON.stringify([invoice, lines]);

    const environment = resolveNrsEnvironment(company?.nrs_environment);

    // Never silently treat a real tenant as a mock invoice flow.
    if (!environment) {
      return json({ ok: false, stage: "resolve_environment", error: "Company NRS environment must be explicitly set to sandbox or production. Mock signing is disabled in this endpoint.", retry_safe: true }, 422);
    }

    const configuredBaseUrl = environment === "production"
      ? company?.nrs_production_base_url
      : company?.nrs_sandbox_base_url;
    const baseUrl = resolveNrsBaseUrl(configuredBaseUrl, environment);
    if (!baseUrl) {
      return json({
        ok: false,
        stage: "resolve_base_url",
        error: `NRS ${environment} base URL must use the approved HTTPS origin`,
        retry_safe: true,
      }, 422);
    }

    /* -----------------------------------------------
       5b. The same check the screens show. Nothing has been sent, so the invoice stays
       as it is and can be corrected and sent again.
    ------------------------------------------------ */

    stage = "local_validation";
    const problems = validateForNrsStrict({ invoice, lines: lines ?? [], company, customer, original })
      .filter((issue) => issue.severity === "error");
    if (problems.length) {
      return json({ ok: false, stage, code: problems[0].code, retry_safe: true,
        error: "Nothing was sent. Correct these details first.",
        errors: problems.map((issue) => issue.message) }, 422);
    }

    /* -----------------------------------------------
       6. Generate IRN
    ------------------------------------------------ */

    stage =
      "generate_irn";

    let irn: string;

    try {
      irn =
        invoice.irn ??
        strictIrn(
          String(
            invoice.number ?? "",
          ),
          String(
            company?.nrs_service_id ??
              "",
          ),
          String(
            invoice.issue_date ??
              "",
          ),
        );
    } catch {
      return json(
        {
          ok: false,
          stage,
          error: "Unable to generate NRS IRN from company configuration",
          retry_safe: true,
        },
        422,
      );
    }

    console.log(
      "NRS_STAGE",
      {
        stage,
        invoice_id:
          invoiceId,
        environment,
        irn,
      },
    );

    /* -----------------------------------------------
       8. Build payload
    ------------------------------------------------ */

    stage =
      "build_payload";

    // The NRS payment status must not be trusted from a stale/manual UI field.
    // Derive it from the server-maintained paid amount, which is updated by
    // confirmed accounting payment allocations.
    const invoiceTotal = Number(invoice.total ?? 0);
    const invoiceAmountPaid = Number(invoice.amount_paid ?? 0);
    if (!Number.isFinite(invoiceTotal) || invoiceTotal < 0 ||
        !Number.isFinite(invoiceAmountPaid) || invoiceAmountPaid < 0 ||
        invoiceAmountPaid > invoiceTotal + 0.01) {
      return json({
        ok: false,
        stage: "payment_status_validation",
        error: "Invoice payment totals are invalid; reconcile the payment ledger before NRS submission",
        retry_safe: true,
      }, 422);
    }
    const ledgerNrsPaymentStatus =
      invoiceTotal > 0 && invoiceAmountPaid + 0.01 >= invoiceTotal
        ? "PAID"
        : "PENDING";
    if (String(invoice.nrs_payment_status ?? "").toUpperCase() !== ledgerNrsPaymentStatus) {
      console.warn("NRS_PAYMENT_STATUS_DERIVED_FROM_LEDGER", {
        invoice_id: invoiceId,
        stored_status: invoice.nrs_payment_status ?? null,
        derived_status: ledgerNrsPaymentStatus,
        amount_paid: invoiceAmountPaid,
        invoice_total: invoiceTotal,
      });
    }
    invoice.nrs_payment_status = ledgerNrsPaymentStatus;

    const payload = mapNrsInvoicePayload({
      invoice, lines: lines ?? [], company, customer, original, irn,
      places: {
        states: places.filter((place) => place.resource_type === "states"),
        lgas: places.filter((place) => place.resource_type === "lgas"),
      },
    });

    /* -----------------------------------------------
       8b. Load taxpayer crypto (before an attempt is opened)
    ------------------------------------------------ */

    stage =
      "load_taxpayer_crypto";

    const {
      data: taxpayerCrypto,
      error:
        cryptoError,
    } =
      await db
        .from(
          "nrs_taxpayer_crypto",
        )
        .select(
          "public_key,certificate",
        )
        .eq(
          "company_id",
          invoice.company_id,
        )
        .eq(
          "environment",
          environment,
        )
        .eq(
          "active",
          true,
        )
        .maybeSingle();

    if (
      cryptoError ||
      !taxpayerCrypto
    ) {
      console.error(
        "NRS_STAGE",
        {
          stage,
          invoice_id:
            invoiceId,
          error:
            "Taxpayer cryptographic configuration missing",
        },
      );

      return json(
        {
          ok: false,
          stage,
          error:
            "Taxpayer cryptographic configuration is required",
          retry_safe: true,
        },
        422,
      );
    }

    console.log(
      "NRS_STAGE",
      {
        stage,
        invoice_id:
          invoiceId,
        crypto_configured:
          true,
      },
    );

    /* -----------------------------------------------
       8c. Load taxpayer credentials (before an attempt is opened)
    ------------------------------------------------ */

    stage =
      "load_taxpayer_credentials";

    const {
      data:
        taxpayerSecrets,
      error:
        taxpayerSecretError,
    } =
      await db.rpc(
        "nrs_read_taxpayer_secrets",
        taxpayerSecretScope(invoice.company_id, environment),
      );

    if (
      taxpayerSecretError
    ) {
      console.error(
        "NRS_STAGE",
        {
          stage,
          invoice_id:
            invoiceId,
          error:
            "Unable to read taxpayer credentials",
        },
      );

      return json(
        {
          ok: false,
          stage,
          error:
            "Unable to load taxpayer NRS credentials",
          retry_safe: true,
        },
        500,
      );
    }

    const secret =
      Array.isArray(
        taxpayerSecrets,
      )
        ? taxpayerSecrets[0]
        : taxpayerSecrets;

    const apiKey =
      String(
        secret?.api_key ?? "",
      ).trim();

    const apiSecret =
      String(
        secret?.api_secret ?? "",
      ).trim();

    if (
      !apiKey ||
      !apiSecret
    ) {
      console.error(
        "NRS_STAGE",
        {
          stage,
          invoice_id:
            invoiceId,
          error:
            "Taxpayer credentials missing",
        },
      );

      return json(
        {
          ok: false,
          stage,
          error:
            "Taxpayer NRS API credentials are not configured for this company/environment",
          retry_safe: true,
        },
        422,
      );
    }

    /*
     * SECURITY:
     * Do NOT log apiKey or apiSecret.
     */
    console.log("NRS_STAGE", { stage, invoice_id: invoiceId, taxpayer_credentials_loaded: true });


    /* -----------------------------------------------
       9. Claim the attempt and record what will be sent
    ------------------------------------------------ */

    stage = "claim_attempt";

    const { data: claimedAttempt, error: claimError } = await db.rpc("nrs_claim_submission_attempt", {
      _invoice_id: invoiceId, _company_id: invoice.company_id, _environment: environment, _created_by: user.id,
    });
    if (claimError || !claimedAttempt) {
      const message = claimError?.message ?? "Unable to create submission attempt";
      const refused = /already (completed|processing)|not ready to send|outcome is unknown/i.test(message);
      return json({ ok: false, stage, error: refused ? message : "Unable to safely start submission" }, refused ? 409 : 500);
    }
    attemptId = String(claimedAttempt);

    const [{ data: claimedInvoice }, { data: claimedLines }] = await Promise.all([
      db.from("invoices").select("*").eq("id", invoiceId).maybeSingle(),
      db.from("invoice_lines").select("*").eq("invoice_id", invoiceId).order("position"),
    ]);
    if (JSON.stringify([claimedInvoice, claimedLines]) !== checkedContent) {
      await db.rpc("nrs_finish_submission_attempt", {
        _attempt_id: attemptId, _status: "failed", _stage: stage, _irn: irn,
        _error_code: "INVOICE_CHANGED_BEFORE_SEND",
        _error_message: "The invoice changed while it was being prepared; nothing was sent",
      });
      return json({ ok: false, stage,
        error: "The invoice changed while it was being prepared. Nothing was sent.",
        retry_safe: true }, 409);
    }

    const { error: payloadAuditError } = await db
      .from("nrs_submission_attempts")
      .update({ request_payload: payload })
      .eq("id", attemptId)
      .eq("status", "processing");
    if (payloadAuditError) {
      console.error("NRS_PAYLOAD_AUDIT_PERSIST_FAILED", { stage, invoice_id: invoiceId });
      await db.rpc("nrs_finish_submission_attempt", {
        _attempt_id: attemptId, _status: "failed", _stage: "payload_audit",
        _irn: irn, _error_code: "NRS_PAYLOAD_AUDIT_FAILED",
        _error_message: "Could not persist canonical invoice request",
      });
      return json({ ok: false, stage: "payload_audit",
        error: "Unable to safely record NRS invoice request; submission was not sent",
        retry_safe: true }, 500);
    }

    /* -----------------------------------------------
       10. Persist pending
    ------------------------------------------------ */

    stage =
      "persist_pending";

    const {
      error:
        pendingError,
    } =
      await db
        .from("invoices")
        .update({
          irn,
          nrs_payment_status: ledgerNrsPaymentStatus,

          submission_status:
            "pending",
        })
        .eq(
          "id",
          invoiceId,
        );

    if (pendingError) {
      throw pendingError;
    }
    undoPending = async () => {
      await db.from("invoices").update({
        irn: invoice.irn ?? null,
        submission_status: invoice.submission_status ?? "not_submitted",
      }).eq("id", invoiceId).eq("submission_status", "pending");
    };

    /* Mock signing is disabled: only real sandbox/production NRS calls may succeed. */

    /* -----------------------------------------------
       12. Resolve NRS base URL
    ------------------------------------------------ */

    stage =
      "resolve_base_url";

    console.log(
      "NRS_STAGE",
      {
        stage,
        invoice_id:
          invoiceId,
        environment,
        base_url:
          baseUrl,
      },
    );

    /* -----------------------------------------------
       14. Build NRS headers
    ------------------------------------------------ */

    const headers = {
      "Content-Type":
        "application/json",

      Accept:
        "application/json",

      "x-api-key":
        apiKey,

      "x-api-secret":
        apiSecret,
    };

    /* -----------------------------------------------
       15. NRS Validate
    ------------------------------------------------ */

    stage =
      "nrs_validate_request";

    console.log(
      "NRS_VALIDATE_REQUEST",
      {
        invoice_id:
          invoiceId,

        business_id:
          company?.nrs_business_id,

        irn,

        environment,

        endpoint:
          `${baseUrl}/api/v1/invoice/validate`,
      },
    );

    let validateResponse: Response;

    try {
      validateResponse =
        await fetch(
          `${baseUrl}/api/v1/invoice/validate`,
          {
            method:
              "POST",

            headers,

            body:
              JSON.stringify(
                payload,
              ),
            redirect: "error",
            signal: AbortSignal.timeout(20000),
          },
        );
    } catch {
      console.error(
        "NRS_VALIDATE_NETWORK_ERROR",
        {
          stage,
          invoice_id:
            invoiceId,
        },
      );

      await db.rpc("nrs_finish_submission_attempt", {
        _attempt_id: attemptId, _status: "failed", _stage: stage, _irn: irn,
        _error_code: "NRS_VALIDATE_NETWORK_ERROR",
        _error_message: "Network failure before signing; review before retrying",
      });
      await undoPending();
      return json({ ok: false, stage, error: "NRS could not be reached. The invoice was not signed.", retry_safe: true }, 502);
    }

    stage =
      "nrs_validate_response";

    const rawValidateData =
      await readBody(
        validateResponse,
      );
    const validateData = sanitizeNrsResponse(rawValidateData, [
      apiKey,
      apiSecret,
      String(taxpayerCrypto?.public_key ?? ""),
      String(taxpayerCrypto?.certificate ?? ""),
    ]);

    console.log(
      "NRS_VALIDATE_RESPONSE",
      {
        invoice_id:
          invoiceId,

        http_status:
          validateResponse.status,

        response_received:
          true,
      },
    );

    if (
      !validateResponse.ok ||
      validateData?.status ===
        false
    ) {
      const message =
        getMessage(
          validateData,
          `NRS validation failed (HTTP ${validateResponse.status})`,
        );

      // NRS says it already has this invoice: ask it before anything is sent again.
      if (nrsMayHoldInvoice(validateResponse.status)) {
        await db.from("invoices").update({
          status: "Validated", submission_status: "timeout",
          submission_response: { stage: "nrs_validate", outcome: "unknown", http_status: validateResponse.status, response: validateData },
        }).eq("id", invoiceId);
        await db.rpc("nrs_finish_submission_attempt", {
          _attempt_id: attemptId, _status: "unknown", _stage: "nrs_validate", _irn: irn,
          _http_status: validateResponse.status, _response_summary: validateData,
          _error_code: "NRS_MAY_HOLD_INVOICE", _error_message: message,
        });
        return json({ ok: false, stage: "nrs_validate", outcome: "unknown", retry_safe: false,
          error: "NRS may already have this invoice. Check with NRS before sending it again.", details: validateData }, 502);
      }

      await db.from("invoices").update({
        status: "Rejected", submission_status: "rejected",
        submission_response: { stage: "nrs_validate", http_status: validateResponse.status, response: validateData },
      }).eq("id", invoiceId);
      await db.rpc("nrs_finish_submission_attempt", {
        _attempt_id: attemptId, _status: "failed", _stage: "nrs_validate", _irn: irn,
        _http_status: validateResponse.status, _response_summary: validateData,
        _error_code: "NRS_VALIDATE_REJECTED", _error_message: message,
      });

      return json(
        {
          ok: false,
          stage:
            "nrs_validate",
          error:
            message,
          details:
            validateData,
        },
        422,
      );
    }

    /* -----------------------------------------------
       16. Persist validation success
    ------------------------------------------------ */

    const validatedAt =
      new Date().toISOString();

    await db
      .from("invoices")
      .update({
        status:
          "Validated",

        submission_status:
          "validated",

        validated_at:
          validatedAt,

        nrs_validated_at:
          validatedAt,

        submission_response: {
          stage:
            "nrs_validate",

          response:
            validateData,
        },
      })
      .eq(
        "id",
        invoiceId,
      );

    /* -----------------------------------------------
       17. NRS Sign
    ------------------------------------------------ */

    stage = "nrs_sign_request";
    signingStarted = true;

    console.log(
      "NRS_SIGN_REQUEST",
      {
        invoice_id:
          invoiceId,

        business_id:
          company?.nrs_business_id,

        irn,

        environment,

        endpoint:
          `${baseUrl}/api/v1/invoice/sign`,
      },
    );

    let signResponse: Response;

    try {
      signResponse =
        await fetch(
          `${baseUrl}/api/v1/invoice/sign`,
          {
            method:
              "POST",

            headers,

            body:
              JSON.stringify(
                payload,
              ),
            redirect: "error",
            signal: AbortSignal.timeout(20000),
          },
        );
    } catch {
      console.error(
        "NRS_SIGN_NETWORK_ERROR",
        {
          stage,
          invoice_id:
            invoiceId,
        },
      );

      await db.rpc("nrs_finish_submission_attempt", {
        _attempt_id: attemptId, _status: "unknown", _stage: stage, _irn: irn,
        _error_code: "NRS_SIGN_OUTCOME_UNKNOWN",
        _error_message: "Signing outcome unknown; reconcile before retrying",
      });
      await db.from("invoices").update({
        submission_status: "timeout",
        submission_response: { stage, outcome: "unknown", message: "Signing outcome unknown; reconcile before retrying" },
      }).eq("id", invoiceId);
      return json({ ok: false, stage, error: "Signing outcome unknown; reconcile before retrying" }, 502);
    }

    stage =
      "nrs_sign_response";

    const rawSignData =
      await readBody(
        signResponse,
      );
    const signData = sanitizeNrsResponse(rawSignData, [
      apiKey,
      apiSecret,
      String(taxpayerCrypto?.public_key ?? ""),
      String(taxpayerCrypto?.certificate ?? ""),
    ]);

    console.log(
      "NRS_SIGN_RESPONSE",
      {
        invoice_id:
          invoiceId,

        http_status:
          signResponse.status,

        response_received:
          true,
      },
    );

    if (
      !signResponse.ok ||
      signData?.status === false
    ) {
      const message = getMessage(
        signData,
        `NRS signing failed (HTTP ${signResponse.status})`,
      );
      // NRS public_message is generic and often mentions duplicate requests even
      // for ordinary validation errors, so classify using specific details/message only.
      const detailText = [
        signData?.error?.details,
        signData?.message,
      ].filter(Boolean).join(" ");
      // Generic/transient signing errors do not prove the invoice was not signed.
      // Preserve the validated state and require reconciliation before any retry.
      const outcomeUnknown =
        signResponse.status >= 500 ||
        nrsMayHoldInvoice(signResponse.status) ||
        /try again later|unable to complete this operation|temporar|timed? ?out|duplicate request/i.test(detailText);

      if (outcomeUnknown) {
        await db.from("invoices").update({
          status: "Validated",
          submission_status: "timeout",
          submission_response: {
            stage: "nrs_sign",
            outcome: "unknown",
            http_status: signResponse.status,
            message: "Signing outcome requires reconciliation before retrying",
            response: signData,
          },
        }).eq("id", invoiceId);

        await db.rpc("nrs_finish_submission_attempt", {
          _attempt_id: attemptId, _status: "unknown", _stage: "nrs_sign",
          _irn: irn, _http_status: signResponse.status,
          _response_summary: signData,
          _error_code: "NRS_SIGN_OUTCOME_UNKNOWN",
          _error_message: "NRS returned an ambiguous signing response; reconcile before retrying",
        });

        return json({
          ok: false,
          stage: "nrs_sign",
          outcome: "unknown",
          retry_safe: false,
          error: "NRS did not confirm whether signing completed. Reconcile this IRN before retrying.",
          details: signData,
        }, 502);
      }

      await db.from("invoices").update({
        status: "Rejected",
        submission_status: "rejected",
        submission_response: {
          stage: "nrs_sign",
          outcome: "rejected",
          http_status: signResponse.status,
          response: signData,
        },
      }).eq("id", invoiceId);

      await db.rpc("nrs_finish_submission_attempt", {
        _attempt_id: attemptId, _status: "failed", _stage: "nrs_sign", _irn: irn,
        _http_status: signResponse.status, _response_summary: signData,
        _error_code: "NRS_SIGN_REJECTED", _error_message: message,
      });

      return json({
        ok: false,
        stage: "nrs_sign",
        outcome: "rejected",
        retry_safe: false,
        error: message,
        details: signData,
      }, 422);
    }

    /* -----------------------------------------------
       18. Extract NRS signing result
    ------------------------------------------------ */

    stage =
      "read_sign_result";

    const returnedIrn =
      signData?.irn ??
      signData?.data?.irn ??
      irn;

    const csid =
      signData?.csid ??
      signData?.data?.csid ??
      null;

    /* -----------------------------------------------
       19. Generate taxpayer QR
    ------------------------------------------------ */

    stage =
      "generate_qr";

    const qr =
      await generateQr(
        returnedIrn,
        taxpayerCrypto,
      );

    /* -----------------------------------------------
       20. Persist complete result
    ------------------------------------------------ */

    stage =
      "persist_success";

    const {
      error:
        persistError,
    } =
      await db
        .from("invoices")
        .update({
          irn:
            returnedIrn,

          csid,

          qr_code_data:
            qr.data,

          qr_code:
            qr.qr,

          status:
            "Signed",

          submission_status:
            "signed",

          nrs_signed_at:
            new Date().toISOString(),

          submitted_at:
            new Date().toISOString(),

          submission_response: {
            stage:
              "nrs_sign",

            response:
              signData,
          },
        })
        .eq(
          "id",
          invoiceId,
        );

    if (persistError) {
      await db.rpc("nrs_finish_submission_attempt", {
        _attempt_id: attemptId, _status: "unknown", _stage: "persist_success",
        _irn: returnedIrn, _error_code: "LOCAL_PERSIST_FAILED_AFTER_SIGN",
        _error_message: "NRS signing succeeded but local persistence failed; reconcile before retrying",
      });
      throw persistError;
    }
    await db.rpc("nrs_finish_submission_attempt", {
      _attempt_id: attemptId, _status: "succeeded", _stage: "complete",
      _irn: returnedIrn, _http_status: signResponse.status,
      _response_summary: { validated: true, signed: true, qr_generated: true },
    });

    return json({
      ok: true,

      environment,

      irn:
        returnedIrn,

      csid,

      status:
        "Signed",

      qr_generated:
        true,

      message:
        "Invoice validated and signed by NRS. APP transmission/clearance is not performed by the SI flow.",
    });
  } catch {
    if (adminDb && attemptId) {
      try {
        await adminDb.rpc("nrs_finish_submission_attempt", {
          _attempt_id: attemptId, _status: signingStarted ? "unknown" : "failed",
          _stage: stage,
          _error_code: signingStarted ? "SIGNING_OUTCOME_UNKNOWN" : "SUBMISSION_FAILED",
          _error_message: signingStarted ? "Error after signing started; reconcile before retrying" : "Submission failed before signing",
        });
      } catch {
        console.error("NRS_ATTEMPT_FINALIZE_FAILED", { stage });
      }
      if (signingStarted && activeInvoiceId) {
        try {
          await adminDb.from("invoices").update({
            submission_status: "timeout",
            submission_response: {
              stage,
              outcome: "unknown",
              message: "An error occurred after signing started; reconcile with NRS before retrying",
            },
          }).eq("id", activeInvoiceId);
        } catch {
          console.error("NRS_INVOICE_RECONCILIATION_STATE_FAILED", { stage });
        }
      }
      if (!signingStarted && undoPending) {
        try {
          await undoPending();
        } catch {
          console.error("NRS_INVOICE_RELEASE_FAILED", { stage });
        }
      }
    }
    console.error(
      "NRS_SUBMIT_UNHANDLED",
      {
        stage,
      },
    );

    return json(
      {
        ok: false,

        stage,

        error: "NRS submission failed unexpectedly",
      },
      500,
    );
  }
});
