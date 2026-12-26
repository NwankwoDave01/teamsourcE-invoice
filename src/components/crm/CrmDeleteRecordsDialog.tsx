import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useDeleteCrmModuleRecords } from "@/hooks/useCrmCustomModules";

export function CrmDeleteRecordsDialog({ moduleKey, ids, name, onClose, onDeleted }: {
  moduleKey: string;
  /** Empty while closed. */
  ids: string[];
  /** What is being deleted, such as “Lekki site” or “3 projects”. */
  name: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const remove = useDeleteCrmModuleRecords(moduleKey);
  const run = () => remove.mutate(ids, {
    onSuccess: () => { toast.success(`${name} deleted`, { description: "You can restore it from the Recycle Bin in Setup." }); onClose(); onDeleted(); },
    onError: (error) => toast.error("Nothing was deleted", { description: error.message }),
  });
  return (
    <AlertDialog open={ids.length > 0} onOpenChange={(open) => { if (!open) onClose(); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
          <AlertDialogDescription>It moves to the Recycle Bin in Setup with its notes, where an administrator can restore it.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={remove.isPending} onClick={(event) => { event.preventDefault(); run(); }}>Delete</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
