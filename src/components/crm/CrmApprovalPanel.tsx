import { useState } from "react";
import { Link } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmRecordApprovals, useDecideCrmApprovalRequest, useRequestCrmApproval } from "@/hooks/useCrmEnterprise";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface CrmApprovalPanelProps {
  /** Omit to show the requests waiting for the signed-in user. */
  record?: { entityType: "deal" | "lead"; entityId: string };
  canRequest?: boolean;
}

export function CrmApprovalPanel({ record, canRequest = false }: CrmApprovalPanelProps) {
  const { user } = useAuth();
  const access = useCrmAccess();
  const approvals = useCrmRecordApprovals(record ?? null);
  const requestApproval = useRequestCrmApproval();
  const decide = useDecideCrmApprovalRequest();
  const [reason, setReason] = useState("");

  const canDecideAny = Boolean(access.data?.canManageSharedViews);
  const rows = (approvals.data ?? []).filter((r) => record || r.approver_user_id === user?.id || canDecideAny);
  const hasPending = rows.some((r) => r.status === "pending");
  const showForm = Boolean(record) && canRequest && !hasPending;
  if (rows.length === 0 && !showForm) return null;

  const submit = async () => {
    if (!record) return;
    try {
      await requestApproval.mutateAsync({ ...record, reason });
      setReason("");
      toast.success("Approval requested");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not request approval.");
    }
  };
  const onDecide = async (requestId: string, decision: "approved" | "rejected") => {
    try {
      await decide.mutateAsync({ requestId, decision });
      toast.success(decision === "approved" ? "Approved" : "Rejected");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not record the decision.");
    }
  };

  return (
    <Card className="rounded-2xl">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4 text-primary" /> {record ? "Approvals" : "Waiting for your approval"}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {rows.map((req) => (
          <div key={req.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm">
            <div className="min-w-0">
              <p className="font-medium">
                {record ? "Approval request" : (
                  <Link className="capitalize text-primary hover:underline" to={`/app/crm/${req.entity_type}s/${req.entity_id}`}>{req.entity_type}</Link>
                )}
                {req.requested_amount !== null && ` · ${req.requested_currency ?? ""} ${Number(req.requested_amount).toLocaleString()}`}
              </p>
              <p className="text-xs text-muted-foreground">{req.reason || "No reason given"} · {new Date(req.created_at).toLocaleDateString()}</p>
            </div>
            {req.status === "pending" && req.requested_by !== user?.id && (req.approver_user_id === user?.id || canDecideAny) ? (
              <div className="flex gap-2">
                <Button size="sm" disabled={decide.isPending} onClick={() => void onDecide(req.id, "approved")}>Approve</Button>
                <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => void onDecide(req.id, "rejected")}>Reject</Button>
              </div>
            ) : (
              <Badge className="capitalize" variant={req.status === "approved" ? "default" : req.status === "rejected" ? "destructive" : "secondary"}>{req.status}</Badge>
            )}
          </div>
        ))}
        {showForm && (
          <div className="flex flex-col items-start gap-2">
            <Input aria-label="Reason for approval" placeholder="Reason (optional)" maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button variant="outline" disabled={requestApproval.isPending} onClick={() => void submit()}>Request approval</Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
