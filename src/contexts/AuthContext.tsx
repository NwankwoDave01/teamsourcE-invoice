import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { getCurrentUser, signOutFromSession, type SessionUser, type MfaAccessState } from "@/lib/authSession";
import { loadActiveMembership, loadUserRoles } from "@/lib/tenantAdmin";
import { supabase } from "@/integrations/supabase/client";
import { SIGN_OUT_KEY, writeIdle } from "@/lib/idleSession";

type Role = "super_admin" | "company_admin" | "finance_officer" | "staff_user";

interface AuthCtx {
  user: SessionUser | null;
  mfa: MfaAccessState | null;
  mfaRequired: boolean;
  loading: boolean;
  authError: string | null;
  membershipError: string | null;
  refreshNotice: string | null;
  refreshNoticeKind: "session" | "membership" | null;
  companyId: string | null;
  roles: Role[];
  crmProfiles: string[];
  isSuperAdmin: boolean;
  signOut: (reason?: "signed_out" | "session_expired") => Promise<void>;
  signOutReason: "signed_out" | "session_expired" | null;
  logoutError: string | null;
  refreshSession: (forceReload?: boolean, silent?: boolean) => Promise<SessionUser | null>;
  refreshMembership: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | undefined>(undefined);

function isTransientFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError")) return true;
  if (!error || typeof error !== "object") return false;
  const status = "status" in error ? error.status : undefined;
  return typeof status === "number" && (status === 408 || status === 425 || status === 429 || status >= 500);
}

const SESSION_REFRESH_NOTICE = "Connection to authentication services failed temporarily. Your current session is still available; retry when connectivity returns.";
const MEMBERSHIP_REFRESH_NOTICE = "Company access could not be refreshed because of a temporary connection problem. Your current company access is still available; retry when connectivity returns.";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [mfa, setMfa] = useState<MfaAccessState | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [membershipError, setMembershipError] = useState<string | null>(null);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);
  const [refreshNoticeKind, setRefreshNoticeKind] = useState<"session" | "membership" | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [crmProfiles, setCrmProfiles] = useState<string[]>([]);
  const currentUid = useRef<string | null>(null);
  const membershipRequest = useRef(0);
  const sessionRequest = useRef(0);
  const loadedUid = useRef<string | null>(null);
  const signingOut = useRef(false);
  const logoutRequest = useRef<Promise<void> | null>(null);
  const silentRefreshRequest = useRef<Promise<SessionUser | null> | null>(null);
  const [signOutReason, setSignOutReason] = useState<"signed_out" | "session_expired" | null>(null);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const loadMembership = useCallback(async (uid: string, preserveOnTransient = false) => {
    const request = ++membershipRequest.current;
    const [membershipResult, rolesResult] = await Promise.allSettled([
      loadActiveMembership(uid),
      loadUserRoles(uid),
    ]);
    if (currentUid.current !== uid || request !== membershipRequest.current) return;

    const failures = [membershipResult, rolesResult]
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map((result) => result.reason as unknown);
    if (failures.length && preserveOnTransient && failures.every(isTransientFailure)) {
      setRefreshNotice(MEMBERSHIP_REFRESH_NOTICE);
      setRefreshNoticeKind("membership");
      return;
    }

    if (membershipResult.status === "rejected") {
      // A failed membership check cannot continue to authorize using stale tenant access.
      setCompanyId(null);
      setRoles([]);
      setCrmProfiles([]);
      setMembershipError("Company membership could not be loaded. Retry to check company access.");
      return;
    }

    const activeCompanyId = membershipResult.value.companyId;
    setCompanyId(activeCompanyId);

    if (rolesResult.status === "rejected") {
      // The company relationship was retrieved successfully, but roles are unknown.
      // Retain that confirmed company ID while clearing any stale role grants.
      setRoles([]);
      setCrmProfiles([]);
      setMembershipError("User roles could not be loaded. Retry to check company access.");
      return;
    }

    const validRoles = new Set<Role>(["super_admin", "company_admin", "finance_officer", "staff_user"]);
    const loadedRoles = rolesResult.value
      .filter((role) => validRoles.has(role.role as Role)
        && (role.role === "super_admin" || (activeCompanyId && role.companyId === activeCompanyId)))
      .map((role) => role.role as Role);
    setRoles(loadedRoles);

    if (!activeCompanyId) {
      setCrmProfiles([]);
    } else {
      setCrmProfiles([]);
      void Promise.resolve(supabase.from("crm_profile_assignments").select("profile")
        .eq("company_id", activeCompanyId).eq("user_id", uid))
        .then(({ data: profileAssignments, error: profileError }) => {
          if (currentUid.current !== uid || request !== membershipRequest.current) return;
          setCrmProfiles(profileError ? [] : [...new Set((profileAssignments ?? []).map((assignment) => assignment.profile))]);
        }).catch(() => {
          if (currentUid.current === uid && request === membershipRequest.current) setCrmProfiles([]);
        });
    }

    setMembershipError(null);
    setRefreshNotice(null);
    setRefreshNoticeKind(null);
  }, []);

  const runSessionRefresh = useCallback(async (forceReload: boolean, silent: boolean): Promise<SessionUser | null> => {
    if (signingOut.current && !forceReload) return null;
    if (forceReload && logoutRequest.current) await logoutRequest.current;
    if (forceReload) signingOut.current = false;
    const request = ++sessionRequest.current;
    const isSilentBackground = silent && !forceReload && currentUid.current !== null;
    if (!isSilentBackground) {
      setAuthError(null);
      setLoading(true);
    }
    try {
      const currentUser = await getCurrentUser();
      const currentMfa = currentUser?.mfa ?? null;
      if (request !== sessionRequest.current) return null;
      const uid = currentUser?.id ?? null;
      if (uid) { setSignOutReason(null); setLogoutError(null); }
      currentUid.current = uid;
      setUser(currentUser);
      setMfa(currentMfa);
      setAuthError(null);
      setRefreshNotice((notice) => notice === SESSION_REFRESH_NOTICE ? null : notice);
      setRefreshNoticeKind((kind) => kind === "session" ? null : kind);
      if (!uid) {
        setMfa(null);
        loadedUid.current = null;
        ++membershipRequest.current;
        setMembershipError(null);
        setRefreshNotice(null);
        setRefreshNoticeKind(null);
        setCompanyId(null);
        setRoles([]);
        setCrmProfiles([]);
        setLoading(false);
        return null;
      }

      if (loadedUid.current === uid && !forceReload) {
        setLoading(false);
        return currentUser;
      }
      loadedUid.current = uid;
      ++membershipRequest.current;
      setMembershipError(null);
      setCompanyId(null);
      setRoles([]);

      if (currentMfa?.requires_mfa && !currentMfa.aal2) {
        loadedUid.current = null;
        setLoading(false);
        return currentUser;
      }

      if (window.location.pathname.replace(/\/$/, "") === "/auth/accept-invite") {
        setLoading(false);
        return currentUser;
      }

      await loadMembership(uid);
      if (request === sessionRequest.current) setLoading(false);
      return currentUser;
    } catch (error) {
      if (request === sessionRequest.current) {
        if (isSilentBackground && currentUid.current && isTransientFailure(error)) {
          setRefreshNotice(SESSION_REFRESH_NOTICE);
          setRefreshNoticeKind("session");
        } else {
          setAuthError(error instanceof Error ? error.message : "Session validation failed.");
        }
        setLoading(false);
      }
      throw error;
    }
  }, [loadMembership]);

  const refreshSession = useCallback((forceReload = false, silent = false): Promise<SessionUser | null> => {
    const shouldDeduplicate = silent && !forceReload && currentUid.current !== null;
    if (shouldDeduplicate && silentRefreshRequest.current) return silentRefreshRequest.current;
    const request = runSessionRefresh(forceReload, silent);
    if (shouldDeduplicate) {
      silentRefreshRequest.current = request;
      void request.then(
        () => { if (silentRefreshRequest.current === request) silentRefreshRequest.current = null; },
        () => { if (silentRefreshRequest.current === request) silentRefreshRequest.current = null; },
      );
    }
    return request;
  }, [runSessionRefresh]);

  useEffect(() => {
    let disposed = false;
    const activeSessionRequest = sessionRequest;
    const activeMembershipRequest = membershipRequest;
    const loadOnFocus = () => {
      if (!disposed) void refreshSession(false, true).catch(() => undefined);
    };
    void refreshSession().catch(() => undefined);
    window.addEventListener("focus", loadOnFocus);
    return () => {
      disposed = true;
      ++activeSessionRequest.current;
      ++activeMembershipRequest.current;
      window.removeEventListener("focus", loadOnFocus);
    };
  }, [refreshSession]);

  const signOut = useCallback((reason: "signed_out" | "session_expired" = "signed_out"): Promise<void> => {
    if (logoutRequest.current) return logoutRequest.current;
    signingOut.current = true;
    const uid = currentUid.current;
    if (uid) writeIdle(uid, { at: Date.now(), status: "expired" });
    try { localStorage.setItem(SIGN_OUT_KEY, JSON.stringify({ at: Date.now(), status: reason })); } catch { /* No credentials are stored. */ }
    setSignOutReason(reason);
    setLogoutError(null);
    ++sessionRequest.current;
    ++membershipRequest.current;
    currentUid.current = null;
    loadedUid.current = null;
    setUser(null);
    setMfa(null);
    setCompanyId(null);
    setRoles([]);
    setCrmProfiles([]);
    setAuthError(null);
    setMembershipError(null);
    setRefreshNotice(null);
    setRefreshNoticeKind(null);
    setLoading(false);
    const request = signOutFromSession().catch((error: unknown) => {
      setLogoutError("You are signed out of this page, but server sign-out could not be confirmed. Retry sign out.");
      throw error;
    }).finally(() => { logoutRequest.current = null; });
    logoutRequest.current = request;
    return request;
  }, []);

  useEffect(() => {
    const synchronize = (event: StorageEvent) => {
      if (event.key !== SIGN_OUT_KEY || !event.newValue || signingOut.current || !currentUid.current) return;
      try {
        const value = JSON.parse(event.newValue);
        if (Number.isFinite(value.at) && value.at > 0 && value.at <= Date.now()
          && (value.status === "signed_out" || value.status === "session_expired")) {
          void signOut(value.status).catch(() => undefined);
        }
      } catch { /* Ignore malformed cross-tab messages. */ }
    };
    window.addEventListener("storage", synchronize);
    return () => window.removeEventListener("storage", synchronize);
  }, [signOut]);

  const refreshMembership = async () => {
    const uid = currentUid.current;
    if (uid && !(mfa?.requires_mfa && !mfa.aal2)) await loadMembership(uid, true);
  };

  return (
    <Ctx.Provider
      value={{
        user,
        mfa,
        mfaRequired: Boolean(mfa?.requires_mfa && !mfa.aal2),
        loading,
        authError,
        membershipError,
        refreshNotice,
        refreshNoticeKind,
        companyId,
        roles,
        crmProfiles,
        isSuperAdmin: roles.includes("super_admin"),
        signOut,
        signOutReason,
        logoutError,
        refreshSession,
        refreshMembership,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
};
