import { CrmModulesManager } from "@/components/crm/CrmModulesManager";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { PageHeader } from "@/components/shared/PageHeader";

export default function CrmCustomModules() {
  return (
    <div>
      <PageHeader title="Custom Modules" description="Record types your company created for itself." />
      <CrmNavigation />
      <main className="p-6"><CrmModulesManager /></main>
    </div>
  );
}
