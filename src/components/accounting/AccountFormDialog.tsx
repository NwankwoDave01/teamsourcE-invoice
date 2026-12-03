import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  ACCOUNT_TYPES,
  ACCOUNT_TYPE_LABELS,
  canManageAccounting,
  getDescendantAccountIds,
  isAccountType,
  isNormalBalance,
  validateAccountDraft,
  type AccountDraft,
  type AccountDraftErrors,
  type CreateChartAccountInput,
  type UpdateChartAccountInput,
} from "@/lib/accounting/chartOfAccounts";
import type { AccountingChartAccount } from "@/integrations/supabase/appSchema";

interface AccountFormDialogProps {
  open: boolean;
  mode: "create" | "edit";
  account?: AccountingChartAccount;
  accounts: AccountingChartAccount[];
  companyId: string;
  isPending: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (input: CreateChartAccountInput) => Promise<unknown>;
  onUpdate: (accountId: string, input: UpdateChartAccountInput) => Promise<unknown>;
}

const emptyDraft = (): AccountDraft => ({
  account_code: "",
  account_name: "",
  account_type: "",
  normal_balance: "",
  account_subtype: "",
  parent_account_id: "",
  is_control_account: false,
  allow_manual_posting: true,
  description: "",
  is_active: true,
});

function accountToDraft(account?: AccountingChartAccount): AccountDraft {
  if (!account) return emptyDraft();
  return {
    account_code: account.account_code,
    account_name: account.account_name,
    account_type: account.account_type,
    normal_balance: account.normal_balance,
    account_subtype: account.account_subtype ?? "",
    parent_account_id: account.parent_account_id ?? "",
    is_control_account: account.is_control_account,
    allow_manual_posting: account.allow_manual_posting,
    description: account.description ?? "",
    is_active: account.is_active,
  };
}

function FieldError({ children }: { children?: string }) {
  return children ? <p className="text-xs text-destructive" role="alert">{children}</p> : null;
}

export function AccountFormDialog({
  open,
  mode,
  account,
  accounts,
  companyId,
  isPending,
  onOpenChange,
  onCreate,
  onUpdate,
}: AccountFormDialogProps) {
  const [form, setForm] = useState<AccountDraft>(() => accountToDraft(account));
  const [errors, setErrors] = useState<AccountDraftErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDeactivate, setConfirmDeactivate] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<AccountDraft | null>(null);
  const isEdit = mode === "edit";

  useEffect(() => {
    if (!open) return;
    setForm(accountToDraft(account));
    setErrors({});
    setSaveError(null);
    setConfirmDeactivate(false);
    setPendingDraft(null);
  }, [open, account]);

  const availableParents = accounts.filter((candidate) => {
    if (!candidate.is_active || candidate.company_id !== companyId) return false;
    if (!isAccountType(form.account_type) || candidate.account_type !== form.account_type) return false;
    if (account && getDescendantAccountIds(accounts, account.id).has(candidate.id)) return false;
    return true;
  });

  const setField = <K extends keyof AccountDraft>(key: K, value: AccountDraft[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
    setSaveError(null);
  };

  const save = async (draft: AccountDraft) => {
    try {
      if (isEdit && account) {
        await onUpdate(account.id, {
          account_name: draft.account_name,
          account_subtype: draft.account_subtype,
          parent_account_id: draft.parent_account_id,
          is_control_account: draft.is_control_account,
          allow_manual_posting: draft.allow_manual_posting,
          description: draft.description,
          is_active: draft.is_active,
        });
      } else {
        await onCreate({
          account_code: draft.account_code,
          account_name: draft.account_name,
          account_type: draft.account_type,
          normal_balance: draft.normal_balance,
          account_subtype: draft.account_subtype,
          parent_account_id: draft.parent_account_id,
          is_control_account: draft.is_control_account,
          allow_manual_posting: draft.allow_manual_posting,
          description: draft.description,
        });
      }
      onOpenChange(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "The account could not be saved.");
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateAccountDraft(form, accounts, companyId, account?.id);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    if (isEdit && account?.is_active && !form.is_active) {
      setPendingDraft(form);
      setConfirmDeactivate(true);
      return;
    }
    void save(form);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{isEdit ? "Edit account" : "Add account"}</DialogTitle>
            <DialogDescription>
              {isEdit ? "Update supported account details. Code, type, and normal balance are locked." : "Add an account to this company’s chart of accounts."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-5">
            {isEdit ? (
              <dl className="grid grid-cols-1 gap-3 rounded-md border border-border bg-muted/30 p-3 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-muted-foreground">Account code</dt><dd className="mt-1 font-mono font-medium">{account?.account_code}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Account type</dt><dd className="mt-1 font-medium">{account && ACCOUNT_TYPE_LABELS[account.account_type]}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Normal balance</dt><dd className="mt-1 font-medium capitalize">{account?.normal_balance}</dd></div>
              </dl>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              {!isEdit && (
                <div className="space-y-2">
                  <Label htmlFor="account-code">Account code <span className="text-destructive">*</span></Label>
                  <Input id="account-code" autoComplete="off" value={form.account_code} onChange={(event) => setField("account_code", event.target.value)} aria-invalid={Boolean(errors.account_code)} />
                  <FieldError>{errors.account_code}</FieldError>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="account-name">Account name <span className="text-destructive">*</span></Label>
                <Input id="account-name" value={form.account_name} onChange={(event) => setField("account_name", event.target.value)} aria-invalid={Boolean(errors.account_name)} />
                <FieldError>{errors.account_name}</FieldError>
              </div>
              {!isEdit && (
                <div className="space-y-2">
                  <Label>Account type <span className="text-destructive">*</span></Label>
                  <Select
                    value={form.account_type}
                    onValueChange={(value) => {
                      setField("account_type", value);
                      const parent = accounts.find((item) => item.id === form.parent_account_id);
                      if (parent && parent.account_type !== value) setField("parent_account_id", "");
                    }}
                  >
                    <SelectTrigger aria-label="Account type"><SelectValue placeholder="Choose account type" /></SelectTrigger>
                    <SelectContent>
                      {ACCOUNT_TYPES.map((type) => <SelectItem key={type} value={type}>{ACCOUNT_TYPE_LABELS[type]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <FieldError>{errors.account_type}</FieldError>
                </div>
              )}
              {!isEdit && (
                <div className="space-y-2">
                  <Label>Normal balance <span className="text-destructive">*</span></Label>
                  <Select value={form.normal_balance} onValueChange={(value) => setField("normal_balance", value)}>
                    <SelectTrigger aria-label="Normal balance"><SelectValue placeholder="Choose normal balance" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="debit">Debit</SelectItem>
                      <SelectItem value="credit">Credit</SelectItem>
                    </SelectContent>
                  </Select>
                  <FieldError>{errors.normal_balance}</FieldError>
                </div>
              )}
              <div className="space-y-2">
                <Label htmlFor="account-subtype">Account subtype</Label>
                <Input id="account-subtype" value={form.account_subtype} onChange={(event) => setField("account_subtype", event.target.value)} aria-invalid={Boolean(errors.account_subtype)} />
                <FieldError>{errors.account_subtype}</FieldError>
              </div>
              <div className="space-y-2">
                <Label>Parent account</Label>
                <Select value={form.parent_account_id || "none"} onValueChange={(value) => setField("parent_account_id", value === "none" ? "" : value)}>
                  <SelectTrigger aria-label="Parent account"><SelectValue placeholder="No parent account" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No parent account</SelectItem>
                    {availableParents.map((parent) => (
                      <SelectItem key={parent.id} value={parent.id}>{parent.account_code} · {parent.account_name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError>{errors.parent_account_id}</FieldError>
              </div>
            </div>

            <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3">
                <div><Label htmlFor="control-account">Control account</Label><p className="text-xs text-muted-foreground">Marks a reconciliation control account.</p></div>
                <Switch id="control-account" checked={form.is_control_account} onCheckedChange={(checked) => setField("is_control_account", checked)} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <div><Label htmlFor="manual-posting">Allow manual posting</Label><p className="text-xs text-muted-foreground">Allow journals to post directly to this account.</p></div>
                <Switch id="manual-posting" checked={form.allow_manual_posting} onCheckedChange={(checked) => setField("allow_manual_posting", checked)} />
              </div>
              {isEdit && (
                <div className="flex items-center justify-between gap-3 sm:col-span-2">
                  <div><Label htmlFor="account-active">Account status</Label><p className="text-xs text-muted-foreground">Inactive accounts are unavailable for new activity.</p></div>
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">{form.is_active ? "Active" : "Inactive"}</span>
                    <Switch id="account-active" checked={form.is_active} onCheckedChange={(checked) => setField("is_active", checked)} />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="account-description">Description</Label>
              <Textarea id="account-description" rows={3} value={form.description} onChange={(event) => setField("description", event.target.value)} aria-invalid={Boolean(errors.description)} />
              <FieldError>{errors.description}</FieldError>
            </div>

            {saveError && <p className="text-sm text-destructive" role="alert">{saveError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>Cancel</Button>
              <Button type="submit" disabled={isPending}>
                {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isEdit ? "Save changes" : "Create account"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDeactivate} onOpenChange={setConfirmDeactivate}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate account?</AlertDialogTitle>
            <AlertDialogDescription>
              This account will remain in the chart for historical reporting but will be unavailable for new activity.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isPending || !pendingDraft}
              onClick={(event) => {
                event.preventDefault();
                if (!pendingDraft) return;
                setConfirmDeactivate(false);
                void save(pendingDraft);
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Deactivate account
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
