import { Building2, ChevronDown } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePlan } from "@/hooks/usePlan";
import { planName } from "@/lib/plan";
import { useCurrentCompany } from "@/hooks/useCompanyData";
import { cn } from "@/lib/utils";

/** Shows which company is open. */
export function WorkspaceSwitcher({ collapsed = false }: { collapsed?: boolean }) {
  const navigate = useNavigate();
  const { data: company } = useCurrentCompany();
  const { state } = usePlan();
  const name = company?.name ?? "Workspace";
  const initials = name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost" size="sm" aria-label={`Workspace: ${name}`} title={name}
          className={cn(
            "h-10 w-full min-w-0 gap-2 px-2 text-sm font-semibold justify-start text-sidebar-accent-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[state=open]:bg-sidebar-accent",
            collapsed && "justify-center px-0",
          )}
        >
          <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-amber-300 text-[11px] font-bold text-slate-900">{initials}</span>
          {!collapsed && <>
            <span className="flex-1 truncate text-left">{name}</span>
            <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 opacity-70" />
          </>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {company && (
          <>
            <DropdownMenuLabel>Current workspace</DropdownMenuLabel>
            <div className="px-2 py-1.5 text-xs">
              <p className="font-medium text-foreground">{company.name}</p>
              <p className="text-muted-foreground">{[state && planName(state), company.tin].filter(Boolean).join(" · ")}</p>
            </div>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
        <DropdownMenuItem onClick={() => navigate("/app/dashboard")}>
          <Building2 className="mr-2 h-4 w-4" /> Tenant workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
