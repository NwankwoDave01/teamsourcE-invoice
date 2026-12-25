import type { ReactNode } from "react";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export function CrmRowMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" aria-label={`Actions for ${label}`}>
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Separates "nothing here yet" from "your filters hide everything". */
export function CrmListEmpty({ icon: Icon, filtered, noun, description, action, onClear }: {
  icon: LucideIcon;
  filtered: boolean;
  noun: string;
  description: string;
  action?: ReactNode;
  onClear: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 p-12 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Icon aria-hidden="true" className="h-5 w-5" /></span>
      <div>
        <h2 className="font-medium">{filtered ? `No ${noun} match this view` : `No ${noun} yet`}</h2>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">{filtered ? "Try another view, or clear the filters to see everything." : description}</p>
      </div>
      {filtered ? <Button type="button" size="sm" variant="outline" onClick={onClear}>Clear filters</Button> : action}
    </div>
  );
}
