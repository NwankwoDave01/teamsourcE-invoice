import { toast } from "sonner";
import { useUpdateCrmActivity } from "@/hooks/useCrm";

export function useMarkActivityDone() {
  const updateActivity = useUpdateCrmActivity();
  const change = async (id: string, completedAt: string | null) => {
    try {
      await updateActivity.mutateAsync({ id, completed_at: completedAt });
      if (completedAt) toast.success("Marked as done", { action: { label: "Undo", onClick: () => void change(id, null) } });
      else toast.success("Back on your list");
    } catch (error) {
      toast.error("This could not be updated", { description: error instanceof Error ? error.message : "Try again." });
    }
  };
  return { markDone: (id: string) => void change(id, new Date().toISOString()), isSaving: updateActivity.isPending };
}
