export interface MfaAccessState {
  enforcement_required: boolean;
  requires_mfa: boolean;
  has_verified_totp: boolean;
  aal: "aal1" | "aal2";
  aal2: boolean;
}

type AuthClient = { rpc(name: string): PromiseLike<{ data: unknown; error: unknown }> };

export async function getMfaAccessState(client: AuthClient): Promise<MfaAccessState> {
  const { data, error } = await client.rpc("current_mfa_access_state");
  if (error) throw error;
  const value = data && typeof data === "object" ? data as Record<string, unknown> : null;
  if (!value
    || typeof value.enforcement_required !== "boolean"
    || typeof value.requires_mfa !== "boolean"
    || typeof value.has_verified_totp !== "boolean"
    || (value.aal !== "aal1" && value.aal !== "aal2")
    || typeof value.aal2 !== "boolean") {
    throw new Error("MFA access state could not be confirmed");
  }
  return value as unknown as MfaAccessState;
}

export async function requireMfaAal2(client: AuthClient): Promise<MfaAccessState> {
  const state = await getMfaAccessState(client);
  if (state.requires_mfa && !state.aal2) {
    const error = new Error("Complete authenticator verification before continuing.");
    Object.assign(error, { code: "mfa_required" });
    throw error;
  }
  return state;
}

export function mfaErrorResponse(error: unknown): { status: number; body: { error: string; code: string } } | null {
  if (!error || typeof error !== "object" || !("code" in error) || error.code !== "mfa_required") return null;
  return { status: 403, body: { error: "Authenticator verification is required", code: "mfa_required" } };
}
