import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useDeleteCrmModuleRecords } from "@/hooks/useCrmCustomModules";
import { useDeleteCrmRecords } from "@/hooks/useCrmRecordCare";
import { CRM_FIELD_MODULES, type CrmFieldModule } from "@/lib/crm/customFields";

const WHAT_GOES: Record<CrmFieldModule, (them: boolean) => string> = {
  leads: (them) => `with ${them ? "their" : "its"} notes, files and activities`,
  contacts: (them) => `with ${them ? "their" : "its"} notes, files and activities. Deals stay, without this contact`,
  deals: (them) => `with ${them ? "their" : "its"} notes, files, activities and stage history`,
};

export function CrmDeleteRecordsDialog({ moduleKey, ids, name, onClose, onDeleted }: {
  /** Leads, contacts, deals or one of the company's own modules. */
  moduleKey: string;
  /** Empty while closed. */
  ids: string[];
  /** What is being deleted, such as “Lekki site” or “3 projects”. */
  name: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const standard = CRM_FIELD_MODULES.find((module) => module.key === moduleKey)?.key;
  const removeStandard = useDeleteCrmRecords(standard ?? "leads");
  const removeCustom = useDeleteCrmModuleRecords(moduleKey);
  const remove = standard ? removeStandard : removeCustom;
  const several = ids.length > 1;
  const run = async () => {
    try {
      await remove.mutateAsync(ids);
    } catch (error) {
      toast.error("Nothing was deleted", { description: error instanceof Error ? error.message : "Try again." });
      return;
    }
    // The page behind may already have dropped the deleted record, so this can't rely on mutation callbacks.
    toast.success(`${name} deleted`, { description: `You can restore ${several ? "them" : "it"} from the Recycle Bin in Setup.` });
    onClose();
    onDeleted();
  };
  return (
    <AlertDialog open={ids.length > 0} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
          <AlertDialogDescription>{standard ? `${several ? "They move" : "It moves"} to the Recycle Bin in Setup ${WHAT_GOES[standard](several)}. An administrator can restore ${several ? "them" : "it"} from there.` : "It moves to the Recycle Bin in Setup with its notes, where an administrator can restore it."}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={remove.isPending} onClick={(event) => { event.preventDefault(); void run(); }}>Delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
