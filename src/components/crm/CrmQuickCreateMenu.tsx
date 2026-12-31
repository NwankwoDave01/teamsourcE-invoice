import { useNavigate } from "react-router-dom";
import { Building2, Clock3, ContactRound, FilePlus2, Package, Plus, TrendingUp, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProTag } from "@/components/plan/ProTag";
import { usePlan } from "@/hooks/usePlan";
import { useCrmCustomModules } from "@/hooks/useCrmCustomModules";
import { modulePath, singularOf } from "@/lib/crm/customModules";
import { moduleIcon } from "@/lib/crm/moduleIcons";

export function CrmQuickCreateMenu() {
  const navigate = useNavigate();
  const { visibleModules } = useCrmCustomModules();
  const { locked } = usePlan();
  const tag = locked && <ProTag className="ml-auto" />;

  const sales = (
    <>
      <DropdownMenuItem onClick={() => navigate("/app/crm/leads?create=1")}>
        <Users className="mr-2 h-4 w-4 text-primary" /> New Lead{tag}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => navigate("/app/crm/contacts?create=1")}>
        <ContactRound className="mr-2 h-4 w-4 text-primary" /> New Contact{tag}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => navigate("/app/crm/accounts?create=1")}>
        <Building2 className="mr-2 h-4 w-4 text-primary" /> New Account{tag}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => navigate("/app/crm/deals?create=1")}>
        <TrendingUp className="mr-2 h-4 w-4 text-primary" /> New Deal{tag}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => navigate("/app/crm/activities?create=1")}>
        <Clock3 className="mr-2 h-4 w-4 text-primary" /> New Activity{tag}
      </DropdownMenuItem>
      {visibleModules.map((module) => {
        const Icon = moduleIcon(module.icon);
        return (
          <DropdownMenuItem key={module.id} onClick={() => navigate(`${modulePath(module.module_key)}?create=1`)}>
            <Icon className="mr-2 h-4 w-4 shrink-0 text-primary" /> <span className="truncate">New {singularOf(module)}</span>
          </DropdownMenuItem>
        );
      })}
    </>
  );
  const invoicing = (
    <>
      <DropdownMenuItem onClick={() => navigate("/app/invoices/new")}>
        <FilePlus2 className="mr-2 h-4 w-4 text-muted-foreground" /> New Invoice
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => navigate("/app/customers/new")}>
        <Users className="mr-2 h-4 w-4 text-muted-foreground" /> New Customer
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => navigate("/app/products/new")}>
        <Package className="mr-2 h-4 w-4 text-muted-foreground" /> New Product
      </DropdownMenuItem>
    </>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className="h-9 w-9 border-primary/50 text-primary hover:text-primary" aria-label="Quick create" title="Create">
          <Plus className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[80vh] w-52 overflow-y-auto">
        <DropdownMenuLabel>Quick create</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {locked ? <>{invoicing}<DropdownMenuSeparator />{sales}</> : <>{sales}<DropdownMenuSeparator />{invoicing}</>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
