import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { NOT_SWITCHED_ON } from "@/components/crm/CrmModulesManager";
import { LoadError } from "@/components/shared/LoadError";
import { useCrmCustomModules, useCrmModuleFields } from "@/hooks/useCrmCustomModules";
import type { CrmRecordField } from "@/lib/crm/customFields";
import type { CrmCustomModule } from "@/lib/crm/customModules";

/** Finds the module named in the address and its fields, or explains why it can't be shown. */
export function CrmModulePage({ children }: { children: (module: CrmCustomModule, fields: CrmRecordField[]) => ReactNode }) {
  const { moduleKey = "" } = useParams();
  const modulesQuery = useCrmCustomModules();
  const module = modulesQuery.modules.find((item) => item.module_key === moduleKey);
  const fieldsQuery = useCrmModuleFields(module?.module_key ?? "");
  if (module && fieldsQuery.data) return <>{children(module, fieldsQuery.fields)}</>;

  const failed = modulesQuery.isError ? modulesQuery : fieldsQuery.isError ? fieldsQuery : null;
  return (
    <div>
      <CrmNavigation />
      <main className="p-6 text-sm text-muted-foreground">
        {failed ? <LoadError subject="this module" onRetry={() => void failed.refetch()} retrying={failed.isFetching} />
          : modulesQuery.data && !modulesQuery.data.installed ? <p>{NOT_SWITCHED_ON}</p>
            : modulesQuery.data && !module ? <><p>This module doesn’t exist, or your account can’t open it.</p><Link to="/app/crm/custom-modules" className="mt-3 inline-block text-primary hover:underline">See all custom modules</Link></>
              : <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading</p>}
      </main>
    </div>
  );
}
