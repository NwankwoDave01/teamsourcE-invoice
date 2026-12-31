import { createClient } from "@supabase/supabase-js";
import type { ApiHandler, ApiRequest } from "../_lib/vercel.js";
import { clearAuthSessionCookies, createAuthClient, getAuthenticatedSession, hasSameOrigin, methodNotAllowed, respondJson } from "../_lib/session.js";
import { getMfaAccessState } from "../_lib/mfa.js";

function bodyOf(req: ApiRequest): Record<string, unknown> {
  return req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
}

function claimsFrom(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/");
    if (!payload) return null;
    return JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as Record<string, unknown>;
  } catch { return null; }
}

const handler: ApiHandler = async (req, res) => {
  if (req.method !== "POST") { methodNotAllowed(res, "POST"); return; }
  if (!hasSameOrigin(req)) { respondJson(res, 403, { error: "Cross-origin request rejected" }); return; }
  // Lets the dashboard leave the button out while the reset is switched off.
  if (bodyOf(req).action === "status") {
    respondJson(res, 200, { enabled: process.env.MFA_ADMIN_RECOVERY_ENABLED === "true" && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) }); return;
  }
  if (process.env.MFA_ADMIN_RECOVERY_ENABLED !== "true") { respondJson(res, 503, { error: "Administrative MFA recovery is not enabled" }); return; }

  const url = process.env.SUPABASE_URL;
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publishableKey || !serviceKey) { respondJson(res, 503, { error: "Recovery service is not configured" }); return; }

  try {
    const userClient = createAuthClient(req, res);
    const session = await getAuthenticatedSession(userClient, req, res);
    if (!session) { respondJson(res, 401, { error: "Authentication required" }); return; }
    const state = await getMfaAccessState(userClient);
    if (!state.session_active) {
      clearAuthSessionCookies(req, res);
      respondJson(res, 401, { error: "Your session has ended. Sign in again.", code: "session_revoked" }); return;
    }
    const claims = claimsFrom(session.accessToken);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const methods = Array.isArray(claims?.amr) ? claims.amr : [];
    const recentTotp = methods.some((method) => method && typeof method === "object"
      && (method as Record<string, unknown>).method === "totp"
      && typeof (method as Record<string, unknown>).timestamp === "number"
      && (method as Record<string, number>).timestamp >= nowSeconds - 300
      && (method as Record<string, number>).timestamp <= nowSeconds + 30);
    if (!claims || claims.aal !== "aal2" || !recentTotp) {
      respondJson(res, 403, { error: "A recently verified authenticator session is required", code: "mfa_required" }); return;
    }
    if (!state.aal2) { respondJson(res, 403, { error: "Authenticator verification is required", code: "mfa_required" }); return; }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: owner, error: ownerError } = await admin.from("software_owners").select("user_id")
      .eq("user_id", session.user.id).limit(1).maybeSingle();
    if (ownerError) throw ownerError;
    if (!owner) { respondJson(res, 403, { error: "Super administrator access is required" }); return; }

    const body = bodyOf(req);
    const action = body.action;
    if (action === "list") {
      const { data, error } = await admin.from("mfa_recovery_requests").select("id,target_user_id,requested_by,approved_by,reason,status,created_at,expires_at,result_code")
        .in("status", ["pending", "approved", "completed", "expired", "failed", "blocked"]).gt("expires_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
        .order("created_at", { ascending: false }).limit(50);
      if (error) throw error;
      respondJson(res, 200, { requests: data ?? [] });
      return;
    }
    if (action === "request") {
      const targetUserId = typeof body.targetUserId === "string" ? body.targetUserId : "";
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!/^[0-9a-f-]{36}$/i.test(targetUserId) || targetUserId === session.user.id || reason.length < 10 || reason.length > 500) {
        respondJson(res, 400, { error: "Provide a valid target account and a recovery reason of 10 to 500 characters" }); return;
      }
      const { data: target, error: userError } = await admin.auth.admin.getUserById(targetUserId);
      if (userError || !target.user) { respondJson(res, 404, { error: "Target account not found" }); return; }
      const { data: superAdminRows, error: superAdminError } = await admin.from("software_owners").select("user_id");
      if (superAdminError) throw superAdminError;
      const superAdmins = new Set<string>((superAdminRows ?? []).flatMap((row) => row.user_id ? [row.user_id] : []));
      const independentAdmins = [...superAdmins].filter((id) => id !== targetUserId);
      const { error: expireError } = await admin.from("mfa_recovery_requests").update({ status: "expired" })
        .eq("target_user_id", targetUserId).in("status", ["pending", "approved"]).lte("expires_at", new Date().toISOString());
      if (expireError) throw expireError;
      const { data, error } = await admin.from("mfa_recovery_requests").insert({
        target_user_id: targetUserId,
        requested_by: session.user.id,
        reason,
        ...(independentAdmins.length < 2 ? { status: "blocked", result_code: "insufficient_independent_superadmins" } : {}),
      }).select("id, status, created_at, expires_at, result_code").single();
      if (error) throw error;
      if (independentAdmins.length < 2) {
        respondJson(res, 409, {
          error: "Recovery is blocked because two independent super administrators other than the target are not available. Escalate through the organization-owner security process; no factor was changed.",
          code: "mfa_recovery_insufficient_approvers",
          request: data,
        });
        return;
      }
      respondJson(res, 201, { request: data });
      return;
    }

    if (action === "approve") {
      const requestId = typeof body.requestId === "string" ? body.requestId : "";
      if (!/^[0-9a-f-]{36}$/i.test(requestId)) { respondJson(res, 400, { error: "A valid recovery request ID is required" }); return; }
      const { data: recovery, error: readError } = await admin.from("mfa_recovery_requests").select("id,target_user_id,requested_by,status,expires_at")
        .eq("id", requestId).eq("status", "pending").gt("expires_at", new Date().toISOString()).maybeSingle();
      if (readError) throw readError;
      if (!recovery) { respondJson(res, 404, { error: "Pending recovery request not found or expired" }); return; }
      if (recovery.target_user_id === session.user.id) { respondJson(res, 403, { error: "The target account cannot approve its own recovery" }); return; }
      if (recovery.requested_by === session.user.id) { respondJson(res, 403, { error: "A different administrator must approve this request" }); return; }
      const { data: superAdminRows, error: superAdminError } = await admin.from("software_owners").select("user_id");
      if (superAdminError) throw superAdminError;
      const superAdmins = new Set<string>((superAdminRows ?? []).flatMap((row) => row.user_id ? [row.user_id] : []));
      if (!superAdmins.has(recovery.requested_by) || !superAdmins.has(session.user.id)) {
        const { error } = await admin.from("mfa_recovery_requests").update({ status: "blocked", result_code: "recovery_admin_role_changed" })
          .eq("id", requestId).eq("status", "pending");
        if (error) throw error;
        respondJson(res, 409, { error: "Both recovery administrators must still be active super administrators. No factor was changed.", code: "mfa_recovery_approver_unavailable" });
        return;
      }
      const independentAdmins = [...superAdmins].filter((id) => id !== recovery.target_user_id);
      if (independentAdmins.length < 2 || recovery.requested_by === recovery.target_user_id) {
        const { error } = await admin.from("mfa_recovery_requests").update({ status: "blocked", result_code: "insufficient_independent_superadmins" })
          .eq("id", requestId).eq("status", "pending");
        if (error) throw error;
        respondJson(res, 409, {
          error: "Recovery is blocked because two independent super administrators other than the target are not available. Escalate through the organization-owner security process; no factor was changed.",
          code: "mfa_recovery_insufficient_approvers",
        });
        return;
      }
      const { data: factors, error: factorsError } = await admin.auth.admin.mfa.listFactors({ userId: recovery.target_user_id });
      if (factorsError) throw factorsError;
      const totpFactors = factors.factors.filter((factor) => factor.factor_type === "totp");
      if (!totpFactors.some((factor) => factor.status === "verified")) {
        respondJson(res, 409, { error: "The account has no verified authenticator factor to recover" }); return;
      }
      const { data: approved, error: approvalError } = await admin.from("mfa_recovery_requests").update({ status: "approved", approved_by: session.user.id })
        .eq("id", requestId).eq("status", "pending").gt("expires_at", new Date().toISOString()).select("id").maybeSingle();
      if (approvalError) throw approvalError;
      if (!approved) { respondJson(res, 409, { error: "This recovery request has already been processed" }); return; }

      // Claim the pending request before changing enforcement state. Two
      // concurrent approvers must not assign re-enrollment to a target when
      // only one of them successfully claims the request.
      const { error: assignmentError } = await admin.from("mfa_rollout_assignments").upsert({
        user_id: recovery.target_user_id,
        required_at: new Date().toISOString(),
        assigned_by: session.user.id,
        reason: "mfa_recovery",
      }, { onConflict: "user_id" });
      if (assignmentError) {
        await admin.from("mfa_recovery_requests").update({ status: "failed", result_code: "reenrollment_assignment_failed" })
          .eq("id", requestId).eq("status", "approved");
        throw assignmentError;
      }

      for (const factor of totpFactors) {
        const { error } = await admin.auth.admin.mfa.deleteFactor({ userId: recovery.target_user_id, id: factor.id });
        if (error) {
          await admin.from("mfa_recovery_requests").update({ status: "failed", result_code: "factor_removal_failed" }).eq("id", requestId);
          throw error;
        }
      }
      const { error: completeError } = await admin.from("mfa_recovery_requests").update({
        status: "completed", completed_at: new Date().toISOString(), result_code: `removed_${totpFactors.length}_totp_factors`,
      }).eq("id", requestId).eq("status", "approved");
      if (completeError) throw completeError;
      respondJson(res, 200, { ok: true, removedFactors: totpFactors.length, message: "Authenticator factors were removed. The user must sign in and enroll a new authenticator; all active sessions are revoked by Supabase." });
      return;
    }
    respondJson(res, 400, { error: "Choose a supported recovery action" });
  } catch (error) {
    const value = error && typeof error === "object" ? error as Record<string, unknown> : {};
    console.error("[mfa-recovery] operation failed", {
      code: typeof value.code === "string" ? value.code.slice(0, 64) : null,
      status: typeof value.status === "number" ? value.status : null,
    });
    respondJson(res, 503, { error: "Administrative MFA recovery could not be completed" });
  }
};

export default handler;
