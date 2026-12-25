import type { ApiHandler, ApiResponse } from "../_lib/vercel.js";
import { bearerToken, clientKey, createServiceClient, runWebhookBatch, secretsMatch, sha256Hex, verifyTurnstile } from "../_lib/crmRuntime.js";

type RpcReply = { status: number; body: unknown };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reply(res: ApiResponse, status: number, body: unknown) {
  res.setHeader("Cache-Control", "no-store");
  res.status(status).json(body);
}

function notAllowed(res: ApiResponse, allow: string) {
  res.setHeader("Allow", allow);
  reply(res, 405, { error: "Method not allowed" });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

const first = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;

const handler: ApiHandler = async (req, res) => {
  const action = first(req.query.action) ?? "";
  const service = createServiceClient();
  if (!service) { reply(res, 503, { error: "The CRM API is not configured" }); return; }

  try {
    // Called by the database scheduler only.
    if (action === "deliver-webhooks") {
      if (req.method !== "POST") { notAllowed(res, "POST"); return; }
      if (!secretsMatch(bearerToken(req), process.env.CRM_WORKER_SECRET)) { reply(res, 401, { error: "Unauthorized" }); return; }
      reply(res, 200, await runWebhookBatch(service));
      return;
    }

    if (action === "webform") {
      const id = first(req.query.id) ?? "";
      if (!UUID.test(id)) { reply(res, 404, { error: "This form is not available" }); return; }
      if (req.method === "GET") {
        const { data, error } = await service.rpc("crm_get_public_webform", { _form_id: id });
        if (error) throw error;
        reply(res, data ? 200 : 404, data ?? { error: "This form is not available" });
        return;
      }
      if (req.method !== "POST") { notAllowed(res, "GET, POST"); return; }
      const body = asRecord(req.body);
      const values = Object.fromEntries(Object.entries(asRecord(body.values))
        .filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      const { data, error } = await service.rpc("crm_submit_webform", {
        _form_id: id, _values: values, _captcha_verified: await verifyTurnstile(body.captchaToken), _client_key: clientKey(req),
      });
      if (error) throw error;
      const result = data as RpcReply;
      reply(res, result.status, result.body);
      return;
    }

    if (action !== "leads" && action !== "contacts" && action !== "deals") { reply(res, 404, { error: "Unknown resource" }); return; }
    if (req.method !== "GET" && req.method !== "POST") { notAllowed(res, "GET, POST"); return; }
    const token = bearerToken(req);
    if (!token) {
      res.setHeader("WWW-Authenticate", "Bearer");
      reply(res, 401, { error: "Send an API token as: Authorization: Bearer <token>" });
      return;
    }
    const params = req.method === "GET"
      ? Object.fromEntries(["limit", "after", "updated_since"].flatMap((key) => {
        const value = first(req.query[key]);
        return value ? [[key, value]] : [];
      }))
      : asRecord(req.body);
    const { data, error } = await service.rpc("crm_api_request", {
      _token_hash: sha256Hex(token), _operation: req.method === "GET" ? "list" : "create", _resource: action, _params: params,
    });
    if (error) throw error;
    const result = data as RpcReply;
    reply(res, result.status, result.body);
  } catch (error) {
    const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
    console.error({ action: `crm/${action.slice(0, 32)}`, event: "unexpected_failure", code: typeof code === "string" ? code : null });
    reply(res, 500, { error: "The request could not be completed" });
  }
};

export default handler;
