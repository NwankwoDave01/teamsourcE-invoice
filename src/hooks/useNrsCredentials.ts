import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { canAdministerCredentials, credentialSaveBody, cryptoSaveBody, parseCredentialStatus } from "@/lib/nrs/credentialContract";

const FN = "nrs-credentials";

async function callFn(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke(FN, { body });
  if (error) throw new Error("We couldn't reach your saved keys. Refresh and try again.");
  if (data && typeof data === "object" && "error" in data) {
    throw new Error("We couldn't confirm that this was done. Refresh and check before trying again.");
  }
  return parseCredentialStatus(data);
}

/** Metadata only — never contains secret values. */
export function useNrsCredentialStatus(environment: string) {
  const { user, companyId } = useAuth();
  return useQuery({
    queryKey: ["nrs-credential-status", user?.id, companyId, environment],
    enabled: Boolean(user && companyId),
    queryFn: () => callFn({ action: "status" }),
    retry: false,
  });
}

export function useSaveNrsCredentials() {
  const qc = useQueryClient();
  const { user, companyId, roles } = useAuth();
  return useMutation({
    mutationFn: async (input: { api_key: string; api_secret: string }) => {
      if (!user || !canAdministerCredentials(roles, companyId)) throw new Error("Only a company administrator can change these.");
      return callFn(credentialSaveBody(input));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["nrs-credential-status", user?.id, companyId] }),
    // React Query otherwise retains mutation variables containing raw credentials.
    gcTime: 0,
  });
}

export function useDisconnectNrsCredentials() {
  const qc = useQueryClient();
  const { user, companyId, roles } = useAuth();
  return useMutation({
    mutationFn: async () => {
      if (!user || !canAdministerCredentials(roles, companyId)) throw new Error("Only a company administrator can change these.");
      return callFn({ action: "disconnect" });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["nrs-credential-status", user?.id, companyId] }),
  });
}

/** Raw crypto is read inside the mutation, never supplied as cached variables. */
export function useSaveNrsCrypto(environment: string) {
  const qc = useQueryClient();
  const { user, companyId, roles } = useAuth();
  return useMutation({
    mutationFn: async (readInput: () => { public_key: string; certificate: string }) => {
      if (!user || !canAdministerCredentials(roles, companyId)) throw new Error("Only a company administrator can change these.");
      const { data, error } = await supabase.functions.invoke(FN, { body: cryptoSaveBody(readInput()) });
      if (error || !data || typeof data !== "object" || data.ok === false || data.error) {
        throw new Error("The certificate save was not confirmed.");
      }
      // Action responses may differ from status. Never return/cache their raw body.
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["nrs-credential-status", user?.id, companyId, environment] }),
    gcTime: 0,
    retry: false,
  });
}

export function useValidateNrsCrypto(environment: string) {
  const qc = useQueryClient();
  const { user, companyId, roles } = useAuth();
  return useMutation({
    mutationFn: async () => {
      if (!user || !canAdministerCredentials(roles, companyId)) throw new Error("Only a company administrator can change these.");
      const { data, error } = await supabase.functions.invoke(FN, { body: { action: "validate_crypto" } });
      if (error || !data || typeof data !== "object" || data.ok === false || data.error) {
        throw new Error("The certificate check did not pass.");
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["nrs-credential-status", user?.id, companyId, environment] }),
    gcTime: 0,
    retry: false,
  });
}
