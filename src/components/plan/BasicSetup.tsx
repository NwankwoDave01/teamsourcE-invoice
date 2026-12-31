import { useState } from "react";
import { BLUE_PANEL } from "@/components/accounting/AccountingLook";
import { CrmSetupGrid, CrmSetupHeader } from "@/components/crm/CrmSetupHub";
import { TryPro } from "@/components/plan/TryPro";
import { getSetupCategories, searchSetup } from "@/lib/crm/setupCatalog";
import { cn } from "@/lib/utils";

// A company admin sees every item, so they know what Pro would let them set up.
const EVERYTHING = getSetupCategories({ isCompanyAdmin: true, canManagePipelines: true, canReadCustomRecords: true, canUseAccounting: true });

/** Setup on Basic: the same page in the same order, with the Sales and Accounting items locked. It loads nothing from Sales. */
export function BasicSetup() {
  const [search, setSearch] = useState("");
  const categories = searchSetup(EVERYTHING, search);
  return (
    <div>
      <CrmSetupHeader home away="/app/dashboard" search={search} onSearchChange={setSearch} onBackToSetup={() => setSearch("")} />
      <div className="space-y-5 px-4 pb-10 pt-5 md:px-8">
        <section aria-labelledby="setup-pro" className={cn(BLUE_PANEL, "flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4 sm:py-4")}>
          <div className="min-w-0"><h2 id="setup-pro" className="text-lg font-bold">Sales and Accounting setup come with Pro</h2><p className="text-sm text-white/90">Everything with a lock opens when you move to Pro. Your invoicing works fully without it.</p></div>
          <TryPro seePlan />
        </section>
        {categories.length > 0 ? <CrmSetupGrid categories={categories} locked onOpen={() => setSearch("")} /> : <p className="text-sm text-muted-foreground">Nothing in Setup matches that.</p>}
      </div>
    </div>
  );
}
