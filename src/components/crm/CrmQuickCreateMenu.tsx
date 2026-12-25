import { useNavigate } from "react-router-dom";
import { Building2, Clock3, ContactRound, FilePlus2, Plus, TrendingUp, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function CrmQuickCreateMenu() {
  const navigate = useNavigate();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="h-9 gap-1.5 px-3" aria-label="Quick create">
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">Create</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Quick create</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/app/crm/leads?create=1")}>
          <Users className="mr-2 h-4 w-4 text-primary" /> New Lead
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate("/app/crm/contacts?create=1")}>
          <ContactRound className="mr-2 h-4 w-4 text-primary" /> New Contact
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate("/app/crm/accounts?create=1")}>
          <Building2 className="mr-2 h-4 w-4 text-primary" /> New Account
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate("/app/crm/deals?create=1")}>
          <TrendingUp className="mr-2 h-4 w-4 text-primary" /> New Deal
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate("/app/crm/activities?create=1")}>
          <Clock3 className="mr-2 h-4 w-4 text-primary" /> New Activity
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate("/app/invoices/new")}>
          <FilePlus2 className="mr-2 h-4 w-4 text-muted-foreground" /> New Invoice
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
