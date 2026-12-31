import { CircleUserRound, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { HuePill } from "@/components/accounting/AccountingLook";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { teamRoleLabels } from "@/lib/tenantAdmin";

export function SignInSettings() {
  const { user, roles, mfa } = useAuth();
  const on = mfa?.has_verified_totp;
  const role = ["company_admin", "finance_officer", "staff_user"].find((item) => (roles as string[]).includes(item));
  return (
    <div className="space-y-4">
      <SettingsCard icon={ShieldCheck} hue="green" title="Two-step sign-in" note="After your password, you type a code from an app on your phone." action={<>
        {mfa && <HuePill hue={on ? "green" : "orange"} label={on ? "On" : "Off"} />}
        <Button asChild variant="outline" size="sm"><Link to="/auth/mfa">{on === false ? "Turn it on" : "Manage"}</Link></Button>
      </>} />
      <SettingsCard icon={CircleUserRound} hue="blue" title="Your account" note="Only you can see this page.">
        <dl className="divide-y divide-border border-t border-border text-sm">
          {[["Name", user?.display_name], ["Email", user?.email], ["Company role", role && teamRoleLabels[role]]].map(([label, value]) => (
            <div key={label} className="flex flex-wrap justify-between gap-x-6 gap-y-1 py-3"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 break-words font-medium">{value || "Not added"}</dd></div>
          ))}
        </dl>
      </SettingsCard>
    </div>
  );
}
