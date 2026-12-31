import { useState } from "react";
import { Bell } from "lucide-react";
import { Link } from "react-router-dom";
import { buildTasks } from "@/components/home/tasks";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useCustomers, useInvoices } from "@/hooks/useCompanyData";
import { customersMissingDetails } from "@/lib/homeFigures";

/** The bell on Basic: the same list as “Needs you” on Home, from any page. */
export function InvoicingBell() {
  const [open, setOpen] = useState(false);
  const invoices = useInvoices();
  const customers = useCustomers();
  const tasks = buildTasks(invoices.data ?? [], customersMissingDetails(customers.data ?? []), new Date());
  const status = !invoices.data ? null : tasks.length === 0 ? "nothing to do" : `${tasks.length} ${tasks.length === 1 ? "thing" : "things"} to do`;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={status ? `Needs you (${status})` : "Needs you"} title="Needs you" className="relative h-9 w-9 text-muted-foreground hover:text-foreground">
          <Bell className="h-4 w-4" />
          {tasks.length > 0 && <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-destructive" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-1rem)] p-0">
        <p className="border-b border-border px-4 py-3 text-sm font-semibold">Needs you</p>
        {invoices.isError && !invoices.data ? <p className="p-4 text-sm text-muted-foreground">Your invoices couldn’t be loaded. Refresh the page.</p>
          : !invoices.data ? <p className="p-4 text-sm text-muted-foreground">Loading…</p>
          : tasks.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Nothing needs you right now.</p> : (
            <ul className="p-1.5">{tasks.map((task) => (
              <li key={task.key}><Link to={task.to} onClick={() => setOpen(false)} className="flex items-start gap-3 rounded-lg px-2.5 py-2 text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <task.icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0"><span className="block font-medium">{task.title}</span><span className="block truncate text-muted-foreground">{task.detail}</span></span>
              </Link></li>
            ))}</ul>
          )}
      </PopoverContent>
    </Popover>
  );
}
