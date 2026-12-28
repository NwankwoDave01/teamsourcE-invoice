import { useState } from "react";
import { format } from "date-fns";
import { ChevronDown, Pencil } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { CrmDeleteRecordsDialog } from "@/components/crm/CrmDeleteRecordsDialog";
import { CrmModulePage } from "@/components/crm/CrmModulePage";
import { CrmModuleRecordDialog } from "@/components/crm/CrmModuleRecordDialog";
import { CrmDetailsCard, CrmRecordLayout } from "@/components/crm/CrmRecordLayout";
import { LoadError } from "@/components/shared/LoadError";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAuth } from "@/contexts/AuthContext";
import { useCrmAccess } from "@/hooks/useCrmAccess";
import { useAssignCrmModuleRecords, useCrmModuleOwners, useCrmModuleRecord } from "@/hooks/useCrmCustomModules";
import { formatFieldValue, type CrmRecordField } from "@/lib/crm/customFields";
import { modulePath, recordTitle, singularOf, type CrmCustomModule } from "@/lib/crm/customModules";

const dateLabel = (value: string) => format(new Date(value), "d MMM yyyy, h:mm aaa");

function RecordDetails({ module, fields, recordId }: { module: CrmCustomModule; fields: CrmRecordField[]; recordId: string }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const canDelete = Boolean(useCrmAccess().data?.canCustomize);
  const query = useCrmModuleRecord(module.module_key, recordId);
  const owners = useCrmModuleOwners(module.module_key).data ?? [];
  const assign = useAssignCrmModuleRecords(module.module_key);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const record = query.data;
  const listPath = modulePath(module.module_key);
  const singular = singularOf(module);

  if (query.isLoading) return <div className="p-10 text-sm text-muted-foreground">Loading {singular.toLowerCase()}…</div>;
  if (query.isError && !record) return <div className="p-6"><LoadError subject={`this ${singular.toLowerCase()}`} onRetry={() => void query.refetch()} retrying={query.isFetching} /></div>;
  if (!record) return <div className="p-6"><Link to={listPath} className="text-sm text-primary hover:underline">Back to {module.label}</Link><p className="mt-4 text-sm text-muted-foreground">This record could not be found or is not available to your account.</p></div>;

  const title = recordTitle(record);
  const newOwners = owners.filter((owner) => owner.value !== record.owner_id);
  const canAssign = record.can_write && owners.some((owner) => owner.value !== user?.id) && newOwners.length > 0;
  const changeOwner = (ownerId: string, name: string) => assign.mutate({ ids: [record.id], ownerId }, {
    onSuccess: () => toast.success(`${title} now belongs to ${name}`),
    onError: (error) => toast.error("The owner could not be changed", { description: error.message }),
  });

  return (
    <>
      <CrmRecordLayout
        backTo={listPath}
        backLabel={module.label}
        title={title}
        actions={<>
          {record.can_write && <Button size="sm" onClick={() => setEditing(true)}><Pencil data-icon="inline-start" />Edit {singular.toLowerCase()}</Button>}
          {(canAssign || canDelete) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="sm" variant="outline">More<ChevronDown className="ml-1 h-3.5 w-3.5" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {canAssign && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>Change owner</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                      {newOwners.map((owner) => <DropdownMenuItem key={owner.value} disabled={assign.isPending} onClick={() => changeOwner(owner.value, owner.label)}>{owner.label}</DropdownMenuItem>)}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                {canAssign && canDelete && <DropdownMenuSeparator />}
                {canDelete && <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setDeleting(true)}>Delete</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>}
        avatar
        eyebrow={singular}
        line={<span>Looked after by {record.owner_id === user?.id ? "you" : record.owner_name ?? "a team member"}</span>}
        link={{ customRecordId: record.id }}
        canWrite={record.can_write}
        documents={false}
      >
        <CrmDetailsCard
          title={`${singular} details`}
          facts={[
            { id: "title", label: `${singular} name`, value: title },
            ...fields.map((field) => ({ id: field.id, label: field.label, value: formatFieldValue(field, record.values[field.field_key]) })),
          ]}
        >
          <dl className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
            <div><dt className="inline">Added </dt><dd className="inline">{dateLabel(record.created_at)}{record.created_by_name ? ` by ${record.created_by_name}` : ""}</dd></div>
            <div><dt className="inline">Last changed </dt><dd className="inline">{dateLabel(record.updated_at)}</dd></div>
          </dl>
          {fields.length === 0 && canDelete && <p className="text-muted-foreground">Add fields such as a date or a status in <Link className="text-primary hover:underline" to={`/app/crm/setup?section=modules&panel=fields&module=${module.module_key}`}>Setup</Link>.</p>}
        </CrmDetailsCard>
      </CrmRecordLayout>
      {editing && <CrmModuleRecordDialog module={module} fields={fields} record={record} onClose={() => setEditing(false)} />}
      <CrmDeleteRecordsDialog moduleKey={module.module_key} ids={deleting ? [record.id] : []} name={title} onClose={() => setDeleting(false)} onDeleted={() => navigate(listPath, { replace: true })} />
    </>
  );
}

export default function CrmModuleRecordDetails() {
  const { recordId = "" } = useParams();
  return <CrmModulePage>{(module, fields) => <RecordDetails key={recordId} module={module} fields={fields} recordId={recordId} />}</CrmModulePage>;
}
