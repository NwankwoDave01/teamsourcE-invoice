import { useCallback, useEffect, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";

interface RecoveryRequest { id: string; target_user_id: string; requested_by: string; approved_by: string | null; reason: string; status: string; created_at: string; expires_at: string }

async function recoveryRequest(action: string, data: Record<string, string> = {}) {
  const response = await fetch("/api/admin/mfa-recovery", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...data }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "MFA recovery request failed.");
  return result as { requests?: RecoveryRequest[]; request?: RecoveryRequest; ok?: boolean };
}

export default function MfaRecovery() {
  const { user } = useAuth();
  const [requests, setRequests] = useState<RecoveryRequest[]>([]);
  const [targetUserId, setTargetUserId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const reload = useCallback(async () => {
    const result = await recoveryRequest("list");
    setRequests(result.requests ?? []);
  }, []);
  useEffect(() => { void reload().catch((err) => setError(err instanceof Error ? err.message : "Could not load recovery requests.")); }, [reload]);

  async function createRequest(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      await recoveryRequest("request", { targetUserId: targetUserId.trim(), reason: reason.trim() });
      setTargetUserId(""); setReason(""); setMessage("Recovery request submitted. A different super administrator must approve it."); await reload();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not submit recovery request."); }
    finally { setBusy(false); }
  }

  async function approve(id: string) {
    setBusy(true); setError(""); setMessage("");
    try { await recoveryRequest("approve", { requestId: id }); setMessage("Recovery completed. Supabase revoked the affected user’s active sessions."); await reload(); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not approve recovery request."); await reload().catch(() => undefined); }
    finally { setBusy(false); }
  }

  return <div className="p-6 space-y-5">
    <PageHeader title="MFA account recovery" description="Two-person administrator workflow for a user who has lost every enrolled authenticator." />
    <Card className="flex gap-3 border-amber-500/30 bg-amber-500/5 p-4 text-sm"><ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" /><div><p className="font-medium">Verify the account holder out of band before creating a request.</p><p className="mt-1 text-muted-foreground">Record a support case ID and the verification method only; do not store identity documents or sensitive personal details. A different, recently authenticated super administrator must approve. For a super administrator target, both recovery administrators must be separate from the target. If two independent administrators are unavailable, recovery is blocked and escalated through the organization-owner security process; there is no one-person bypass. Supabase then removes all TOTP factors and revokes the user’s sessions. The user must enroll a new authenticator at next sign-in. This process stays disabled until the complete isolated-staging recovery test passes and management enables the server feature flag.</p></div></Card>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}{message && <p role="status" className="text-sm text-emerald-700">{message}</p>}
    <Card className="space-y-4 p-5"><h2 className="font-semibold">Start a recovery request</h2><form onSubmit={createRequest} className="space-y-3">
      <div className="space-y-1"><Label htmlFor="target-user">Target user ID</Label><Input id="target-user" value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)} placeholder="Supabase user UUID" required /></div>
      <div className="space-y-1"><Label htmlFor="recovery-reason">Support case and verification notes</Label><Input id="recovery-reason" value={reason} onChange={(e) => setReason(e.target.value)} minLength={10} maxLength={500} required placeholder="Case ID and approved identity verification completed" /></div>
      <Button disabled={busy || !user}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit for second-person approval</Button>
    </form></Card>
    <Card className="space-y-3 p-5"><h2 className="font-semibold">Recent recovery requests</h2>{requests.length ? requests.map((item) => <div key={item.id} className="flex flex-col gap-3 border-t pt-3 text-sm md:flex-row md:items-start md:justify-between">
      <div className="space-y-1"><p className="font-medium">{item.status} · target {item.target_user_id}</p><p className="text-muted-foreground">{item.reason}</p><p className="text-xs text-muted-foreground">Requested by {item.requested_by} · expires {new Date(item.expires_at).toLocaleString()}</p></div>
      {item.status === "pending" && item.requested_by !== user?.id && <Button disabled={busy} variant="destructive" onClick={() => void approve(item.id)}>Approve factor reset</Button>}
      {item.status === "pending" && item.requested_by === user?.id && <span className="text-xs text-muted-foreground">Awaiting a different administrator</span>}
    </div>) : <p className="text-sm text-muted-foreground">No active recovery requests.</p>}</Card>
  </div>;
}
