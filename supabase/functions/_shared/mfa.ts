type MfaClient = { rpc(name: string): PromiseLike<{ data: unknown; error: unknown }> };

export async function checkMfaAal2(client: MfaClient): Promise<{ allowed: boolean; unavailable: boolean; sessionActive: boolean }> {
  const { data, error } = await client.rpc("current_mfa_access_state");
  if (error || !data || typeof data !== "object") return { allowed: false, unavailable: true, sessionActive: false };
  const state = data as Record<string, unknown>;
  if (typeof state.requires_mfa !== "boolean" || typeof state.aal2 !== "boolean" || typeof state.session_active !== "boolean") {
    return { allowed: false, unavailable: true, sessionActive: false };
  }
  return {
    allowed: state.session_active && (!state.requires_mfa || state.aal2),
    unavailable: false,
    sessionActive: state.session_active,
  };
}

export function mfaResponse(unavailable: boolean) {
  return new Response(JSON.stringify({
    error: unavailable ? "MFA authorization could not be confirmed" : "Authenticator verification is required",
    code: unavailable ? "mfa_state_unavailable" : "mfa_required",
  }), { status: unavailable ? 503 : 403, headers: { "Content-Type": "application/json" } });
}
