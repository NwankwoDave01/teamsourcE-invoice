import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  ACCOUNT_TYPES,
  accountKeeper,
  getDescendantAccountIds,
  isAccountType,
  suggestAccountCode,
  usualBalance,
  validateAccountDraft,
  type AccountDraft,
  type AccountDraftErrors,
  type CreateChartAccountInput,
  type UpdateChartAccountInput,
} from "@/lib/accounting/chartOfAccounts";
import { accountingProblem, GROUPS } from "@/lib/accounting/words";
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
  const [codeTyped, setCodeTyped] = useState(false);
  const isEdit = mode === "edit";

  useEffect(() => {
    if (!open) return;
    setForm(accountToDraft(account));
    setErrors({});
    setSaveError(null);
    setCodeTyped(false);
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
      setSaveError(accountingProblem(error));
    }
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateAccountDraft(form, accounts, companyId, account?.id);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    void save(form);
  };

  const chooseType = (type: string) => {
    if (!isAccountType(type)) return;
    const parent = accounts.find((item) => item.id === form.parent_account_id);
    setForm({
      ...form, account_type: type, normal_balance: usualBalance(type),
      account_code: codeTyped ? form.account_code : suggestAccountCode(accounts, type),
      parent_account_id: parent && parent.account_type !== type ? "" : form.parent_account_id,
    });
    setErrors({});
    setSaveError(null);
  };
  const kept = account ? accountKeeper(account) === "ts360" : false;
  const optional = <span className="font-normal text-muted-foreground">(optional)</span>;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!isPending) onOpenChange(next); }}>
      <DialogContent className="max-h-[92vh] max-w-[calc(100%-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit account" : "Add an account"}</DialogTitle>
          <DialogDescription>{isEdit && account ? `${account.account_code} · ${GROUPS[account.account_type].title}. The code and type can’t change.` : "A new heading to sort your money under."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="account-name">Name</Label>
            <Input id="account-name" value={form.account_name} placeholder="Such as: Fuel and transport" onChange={(event) => setField("account_name", event.target.value)} aria-invalid={Boolean(errors.account_name)} />
            <FieldError>{errors.account_name}</FieldError>
          </div>
          {!isEdit && (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
              <div className="space-y-1.5">
                <Label htmlFor="account-type">What is it for?</Label>
                <Select value={form.account_type} onValueChange={chooseType}>
                  <SelectTrigger id="account-type"><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{ACCOUNT_TYPES.map((type) => <SelectItem key={type} value={type}>{GROUPS[type].title} ({GROUPS[type].note.toLowerCase()})</SelectItem>)}</SelectContent>
                </Select>
                <FieldError>{errors.account_type}</FieldError>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="account-code">Code</Label>
                <Input id="account-code" autoComplete="off" value={form.account_code} onChange={(event) => { setCodeTyped(true); setField("account_code", event.target.value); }} aria-invalid={Boolean(errors.account_code)} />
                <FieldError>{errors.account_code}</FieldError>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="account-description">Note {optional}</Label>
            <Textarea id="account-description" rows={2} value={form.description} onChange={(event) => setField("description", event.target.value)} />
          </div>
          <details open={Boolean(errors.parent_account_id) || undefined} className="group rounded-xl border border-border px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium">More options for accountants</summary>
            <div className="mt-4 space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="account-parent">Sits under</Label>
                  <Select value={form.parent_account_id || "none"} onValueChange={(value) => setField("parent_account_id", value === "none" ? "" : value)}>
                    <SelectTrigger id="account-parent"><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="none">No other account</SelectItem>{availableParents.map((parent) => <SelectItem key={parent.id} value={parent.id}>{parent.account_code} · {parent.account_name}</SelectItem>)}</SelectContent>
                  </Select>
                  <FieldError>{errors.parent_account_id}</FieldError>
                </div>
                <div className="space-y-1.5"><Label htmlFor="account-subtype">Subtype</Label><Input id="account-subtype" value={form.account_subtype} onChange={(event) => setField("account_subtype", event.target.value)} /></div>
                {!isEdit && <div className="space-y-1.5">
                  <Label htmlFor="account-balance">Normal balance</Label>
                  <Select value={form.normal_balance} onValueChange={(value) => setField("normal_balance", value)}><SelectTrigger id="account-balance"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent><SelectItem value="debit">Debit</SelectItem><SelectItem value="credit">Credit</SelectItem></SelectContent></Select>
                </div>}
              </div>
              {!kept && <div className="flex items-center justify-between gap-3">
                <div><Label htmlFor="manual-posting">People can write entries to it</Label><p className="text-muted-foreground">Leave this on for expenses and bank accounts.</p></div>
                <Switch id="manual-posting" checked={form.allow_manual_posting} onCheckedChange={(checked) => setField("allow_manual_posting", checked)} />
              </div>}
            </div>
          </details>
          {saveError && <p className="text-sm text-destructive" role="alert">{saveError}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={isPending}>Cancel</Button>
            <Button type="submit" disabled={isPending}>{isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{isEdit ? "Save changes" : "Add account"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
