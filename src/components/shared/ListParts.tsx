import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Groups with nothing in them stay, but cannot be pressed. */
export function ListTabs<T extends string>({ label, tabs, value, onChange }: {
  label: string; tabs: readonly { key: T; label: string; count: number }[]; value: NoInfer<T>; onChange: (key: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full gap-1 overflow-x-auto">
      {tabs.map((tab) => {
        const active = tab.key === value;
        return (
          <button key={tab.key} type="button" aria-pressed={active} disabled={!tab.count && !active} onClick={() => onChange(tab.key)}
            className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground")}>
            {tab.label}<span className={cn("tabular-nums", active && "opacity-90")}>{tab.count}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PageButtons({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3 text-sm text-muted-foreground">
      <span>Page {page} of {pages}</span>
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
      <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
    </div>
  );
}

export function ConfirmDelete({ name, what, onCancel, onConfirm }: { name: string | null; what: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <AlertDialog open={name !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this {what}?</AlertDialogTitle>
          <AlertDialogDescription><span className="font-medium text-foreground">{name}</span> will be removed from your list for good. Invoices already made stay as they are.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete {what}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
