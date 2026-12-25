import { CrmDetailsCard } from "@/components/crm/CrmRecordLayout";
import { useCrmRecordCustomFields } from "@/hooks/useCrmCustomFields";
import { formatFieldValue, type CrmFieldModule } from "@/lib/crm/customFields";

/** The company's own fields on a record page. Nothing shows until a field exists. */
export function CrmCustomFieldsCard({ moduleKey, recordId }: { moduleKey: CrmFieldModule; recordId: string }) {
  const { fields, values, isLoading, isError } = useCrmRecordCustomFields(moduleKey, recordId);
  if (isError) return <CrmDetailsCard title="More details"><p role="alert" className="text-destructive">These details couldn’t be loaded. Refresh the page to try again.</p></CrmDetailsCard>;
  if (fields.length === 0) return null;
  if (isLoading) return <CrmDetailsCard title="More details"><p className="text-muted-foreground">Loading details</p></CrmDetailsCard>;
  return (
    <CrmDetailsCard
      title="More details"
      facts={fields.map((field) => ({ id: field.id, label: field.label, value: formatFieldValue(field, values?.[field.field_key]) }))}
    />
  );
}
