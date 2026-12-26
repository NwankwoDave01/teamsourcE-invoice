import { useState } from "react";
import { EyeOff, Loader2, Plus } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { CrmRowMenu } from "@/components/crm/CrmListParts";
import { CrmModuleDialog } from "@/components/crm/CrmModuleDialog";
import { LoadError } from "@/components/shared/LoadError";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useCrmCustomModules, useSaveCrmModule } from "@/hooks/useCrmCustomModules";
import { modulePath, type CrmCustomModule } from "@/lib/crm/customModules";
import { moduleIcon } from "@/lib/crm/moduleIcons";

const fieldsPath = (moduleKey: string) => `/app/crm/setup?section=modules&panel=fields&module=${moduleKey}`;

export const NOT_SWITCHED_ON = "This feature isn’t switched on yet. Your administrator needs to finish a system update first.";

/** Every module as a card; people who can customize the CRM can also add, edit and hide them. */
export function CrmModulesManager() {
  const navigate = useNavigate();
  const canCustomize = Boolean(useCrmAccess().data?.canCustomize);
  const query = useCrmCustomModules();
  const save = useSaveCrmModule();
  const [dialog, setDialog] = useState<{ module: CrmCustomModule | null } | null>(null);
  const shown = canCustomize ? query.modules : query.visibleModules;

  const setHidden = (module: CrmCustomModule, is_hidden: boolean) => save.mutate({ id: module.id, is_hidden }, {
    onSuccess: () => toast.success(is_hidden ? `${module.label} hidden from the menu` : `${module.label} is back in the menu`, { description: is_hidden ? "Its records are kept." : undefined }),
    onError: (error) => toast.error("The module could not be changed", { description: error.message }),
  });

  if (query.isError && !query.data) return <Card><LoadError subject="your modules" onRetry={() => void query.refetch()} retrying={query.isFetching} /></Card>;
  if (query.data && !query.data.installed) return <Card className="p-5 text-sm text-muted-foreground">{NOT_SWITCHED_ON}</Card>;
  if (!query.data) return <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading modules</p>;

  const newButton = canCustomize && <Button size="sm" onClick={() => setDialog({ module: null })}><Plus data-icon="inline-start" />New module</Button>;
  return (
    <section aria-label="Custom modules" className="space-y-4">
      {shown.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 p-12 text-center">
          <h2 className="font-medium">{canCustomize ? "Track anything your business needs" : "No custom modules yet"}</h2>
          <p className="max-w-md text-sm text-muted-foreground">{canCustomize ? "Create your own record types, such as Projects, Vehicles or Contracts. Each one gets its own menu item, list, form and record page." : "When your administrator adds a module, it will appear here and in the menu."}</p>
          {newButton}
        </Card>
      ) : <>
        {newButton && <div className="flex items-center justify-between gap-3"><p className="text-sm text-muted-foreground">Your own record types. Each one has its own menu item, list, form and record page.</p>{newButton}</div>}
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((module) => {
            const Icon = moduleIcon(module.icon);
            return (
              <li key={module.id}>
                <Card className="relative flex h-full items-start gap-3 p-4 transition-colors hover:border-primary/40">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Icon aria-hidden="true" className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <Link to={modulePath(module.module_key)} className="break-words font-medium after:absolute after:inset-0 hover:text-primary focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring">{module.label}</Link>
                    {module.description && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{module.description}</p>}
                    {module.is_hidden && <Badge variant="outline" className="mt-2"><EyeOff aria-hidden="true" className="mr-1 h-3 w-3" />Hidden from the menu</Badge>}
                  </div>
                  {canCustomize && <div className="relative z-10 -mr-1 -mt-1">
                    <CrmRowMenu label={module.label}>
                      <DropdownMenuItem onClick={() => setDialog({ module })}>Edit name and icon</DropdownMenuItem>
                      <DropdownMenuItem asChild><Link to={fieldsPath(module.module_key)}>Manage fields</Link></DropdownMenuItem>
                      <DropdownMenuItem disabled={save.isPending} onClick={() => setHidden(module, !module.is_hidden)}>{module.is_hidden ? "Show in the menu" : "Hide from the menu"}</DropdownMenuItem>
                    </CrmRowMenu>
                  </div>}
                </Card>
              </li>
            );
          })}
        </ul>
      </>}
      {dialog && (
        <CrmModuleDialog
          key={dialog.module?.id ?? "new"}
          module={dialog.module}
          modules={query.modules}
          onClose={() => setDialog(null)}
          onCreated={(moduleKey) => { setDialog(null); navigate(fieldsPath(moduleKey)); }}
        />
      )}
    </section>
  );
}
