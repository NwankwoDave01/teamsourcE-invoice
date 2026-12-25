import { toast } from "sonner";
import { useUpdateCrmActivity } from "@/hooks/useCrm";

export function useMarkActivityDone() {
  const updateActivity = useUpdateCrmActivity();
  const markDone = async (id: string) => {
    try {
      await updateActivity.mutateAsync({ id, completed_at: new Date().toISOString() });
      toast.success("Activity marked done");
    } catch (error) {
      toast.error("Activity could not be updated", { description: error instanceof Error ? error.message : "Try again." });
    }
  };
  return { markDone: (id: string) => void markDone(id), isSaving: updateActivity.isPending };
}
