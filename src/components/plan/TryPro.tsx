import { Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { usePlan, useStartTrial } from "@/hooks/usePlan";
import { BRAND } from "@/lib/brand";
import { planError } from "@/lib/plan";

const WHITE = "bg-white text-primary hover:bg-white/90 hover:text-primary";

/** The way on to Pro: a free trial once, then a person to talk to. Only a company admin can start it. */
export function TryPro({ seePlan }: { seePlan?: boolean }) {
  const { roles } = useAuth();
  const { state } = usePlan();
  const start = useStartTrial();
  if (!state || state.pro) return null;
  const admin = roles.includes("company_admin");
  const begin = async () => {
    try {
      await start.mutateAsync();
      toast.success("Pro is on for 14 days", { description: "Sales and Accounting are open for your whole team." });
    } catch (error) { toast.error(planError(error)); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!admin ? <p className="text-sm text-white/90">Ask your company admin about Pro.</p>
        : state.trial_used ? <Button asChild className={WHITE}><a href={`mailto:${BRAND.supportEmail}?subject=${encodeURIComponent("Moving to Pro")}`}>Contact us about Pro</a></Button>
        : <Button className={WHITE} disabled={start.isPending} onClick={() => void begin()}>{start.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Try Pro free for 14 days</Button>}
      {seePlan && <Button asChild variant="ghost" className="text-white hover:bg-white/15 hover:text-white"><Link to="/app/settings?tab=plan">See your plan</Link></Button>}
    </div>
  );
}
