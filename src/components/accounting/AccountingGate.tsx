import { BookOpen, Loader2 } from "lucide-react";
import { Link, Outlet } from "react-router-dom";
import { LoadError } from "@/components/shared/LoadError";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAccountingSwitch } from "@/hooks/useAccountingSwitch";

/** Accounting pages open only for companies that switched accounting on. */
export function AccountingGate() {
  const { on, isLoading, isError, refetch } = useAccountingSwitch();
  if (on) return <Outlet />;
  return (
    <div>
      <PageHeader title="Accounting" />
      <div className="p-6">
        <Card className="shadow-elegant-sm">
          {isLoading ? <p className="flex items-center justify-center py-12 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading…</p>
            : isError ? <LoadError subject="accounting" onRetry={() => void refetch()} />
            : (
              <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
                <BookOpen aria-hidden="true" className="h-8 w-8 text-primary" />
                <p className="font-semibold">Accounting is switched off</p>
                <p className="max-w-md text-sm text-muted-foreground">Invoices, payments and NRS work without it. An administrator can switch it on in Settings.</p>
                <Button asChild size="sm"><Link to="/app/settings?tab=accounting">Open Settings</Link></Button>
              </div>
            )}
        </Card>
      </div>
    </div>
  );
}
