import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useSaveCrmModule } from "@/hooks/useCrmCustomModules";
import { moduleKeyFromLabel, type CrmCustomModule } from "@/lib/crm/customModules";
import { MODULE_ICONS } from "@/lib/crm/moduleIcons";
import { cn } from "@/lib/utils";

/** Creates a module, or edits one. Mount it only while it is open. */
export function CrmModuleDialog({ module, modules, onClose, onCreated }: {
  module: CrmCustomModule | null;
  modules: CrmCustomModule[];
  onClose: () => void;
  onCreated: (moduleKey: string) => void;
}) {
  const save = useSaveCrmModule();
  const [label, setLabel] = useState(module?.label ?? "");
  const [singular, setSingular] = useState(module?.singular_label ?? "");
  const [description, setDescription] = useState(module?.description ?? "");
  const [icon, setIcon] = useState(module?.icon ?? "package");
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = label.trim();
    if (!name) return setProblem("Enter a name for the module.");
    if (modules.some((other) => other.id !== module?.id && other.label.toLowerCase() === name.toLowerCase())) return setProblem("You already have a module with this name.");
    setProblem(null);
    const values = { label: name, singular_label: singular.trim() || null, description: description.trim() || null, icon };
    try {
      if (module) {
        await save.mutateAsync({ id: module.id, ...values });
        toast.success("Module updated");
        onClose();
      } else {
        const module_key = moduleKeyFromLabel(name, modules.map((item) => item.module_key));
        await save.mutateAsync({ ...values, module_key, position: Math.min(500, Math.max(-1, ...modules.map((item) => item.position)) + 1) });
        toast.success(`${name} created`, { description: "It is now in the menu under Sales." });
        onCreated(module_key);
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The module could not be saved.");
    }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{module ? "Edit module" : "New module"}</DialogTitle>
          <DialogDescription>{module ? "Renaming a module keeps its records and fields." : "A module is your own type of record, such as Projects, Vehicles or Contracts."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-module-label">Name in the menu</Label>
              <Input id="crm-module-label" autoFocus maxLength={80} placeholder="e.g. Projects" value={label} onChange={(event) => setLabel(event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="crm-module-singular">Name for one record</Label>
              <Input id="crm-module-singular" maxLength={80} placeholder="e.g. Project" value={singular} onChange={(event) => setSingular(event.target.value)} />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="crm-module-description">What is it for? (optional)</Label>
            <Input id="crm-module-description" maxLength={200} placeholder="e.g. Installation work for customers" value={description} onChange={(event) => setDescription(event.target.value)} />
          </div>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">Icon</legend>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(MODULE_ICONS).map(([key, { label: name, icon: Icon }]) => (
                <button
                  key={key}
                  type="button"
                  aria-label={name}
                  aria-pressed={icon === key}
                  title={name}
                  onClick={() => setIcon(key)}
                  className={cn("flex size-9 items-center justify-center rounded-md border text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", icon === key && "border-primary bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary")}
                >
                  <Icon aria-hidden="true" className="h-4 w-4" />
                </button>
              ))}
            </div>
          </fieldset>
          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={save.isPending}>{save.isPending && <Loader2 data-icon="inline-start" className="animate-spin" />}{module ? "Save changes" : "Create module"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
