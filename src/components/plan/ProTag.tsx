import { cn } from "@/lib/utils";

/** Marks something that comes with Pro. It is shown only to companies on Basic. */
export const ProTag = ({ className }: { className?: string }) => (
  <span className={cn("inline-flex shrink-0 items-center rounded bg-red-600 px-1.5 py-px text-[10px] font-bold uppercase leading-4 tracking-wide text-white", className)}>Pro</span>
);
