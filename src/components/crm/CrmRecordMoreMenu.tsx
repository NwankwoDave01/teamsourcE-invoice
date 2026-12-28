import { useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import type { CrmFieldModule } from "@/lib/crm/customFields";
import { CrmDeleteRecordsDialog } from "./CrmDeleteRecordsDialog";

/** Rarely used actions on a lead, contact or deal page. Shown only to people who may use one. */
export function CrmRecordMoreMenu({ moduleKey, id, name }: { moduleKey: CrmFieldModule; id: string; name: string }) {
  const navigate = useNavigate();
  const canDelete = Boolean(useCrmAccess().data?.canCustomize);
  const [deleting, setDeleting] = useState(false);
  if (!canDelete) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button size="icon" variant="outline" className="h-9 w-9" aria-label="More" title="More"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting(true)}>Delete</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CrmDeleteRecordsDialog moduleKey={moduleKey} ids={deleting ? [id] : []} name={name} onClose={() => setDeleting(false)} onDeleted={() => navigate(`/app/crm/${moduleKey}`, { replace: true })} />
    </>
  );
}
