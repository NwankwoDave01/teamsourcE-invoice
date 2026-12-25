import { useEffect, useState } from "react";
import { CrmCustomFieldInputs } from "@/components/crm/CrmCustomFieldInputs";
import { useCrmRecordCustomFields, useSaveCrmRecordValues } from "@/hooks/useCrmCustomFields";
import { changedValues, draftFromValues, validateDraft, type CrmCustomFieldDraft, type CrmFieldModule } from "@/lib/crm/customFields";

const noDraft: CrmCustomFieldDraft = {};

/**
 * The company's own fields inside a lead, contact or deal form. The record is saved first and
 * these values second, because the record must exist before values can belong to it.
 */
export function useCrmCustomFieldsForm({ moduleKey, open, recordId }: { moduleKey: CrmFieldModule; open: boolean; recordId?: string }) {
  const { fields, values, isLoading, isRefreshing, isError, retry } = useCrmRecordCustomFields(moduleKey, recordId, open);
  const saveValues = useSaveCrmRecordValues(moduleKey);
  const [state, setState] = useState<{ filledFor: string | null; before: CrmCustomFieldDraft; draft: CrmCustomFieldDraft }>({ filledFor: null, before: noDraft, draft: noDraft });
  const formKey = open ? recordId ?? "new" : null;
  // Fill the form once per opening, with the newest values. A later background refresh must not
  // replace what someone typed.
  const isReady = formKey !== null && state.filledFor === formKey;
  const canFill = !isLoading && !isRefreshing && !isError;
  useEffect(() => {
    if (state.filledFor === formKey || (formKey && !canFill)) return;
    const start = formKey ? draftFromValues(fields, values ?? {}) : noDraft;
    setState({ filledFor: formKey, before: start, draft: start });
  }, [formKey, state.filledFor, canFill, fields, values]);
  const isWaiting = open && !isReady && !isError;

  return {
    /** True while the form should not be saved. */
    isBusy: isWaiting || saveValues.isPending,
    validate: () => isReady ? validateDraft(fields, state.draft) : null,
    /** Saves nothing when the fields could not be loaded, so stored values are never cleared by accident. */
    save: async (savedRecordId: string) => {
      if (!isReady) return;
      const changes = changedValues(fields, state.before, state.draft);
      if (Object.keys(changes).length === 0) return;
      await saveValues.mutateAsync({ recordId: savedRecordId, values: changes });
      setState((current) => ({ ...current, before: current.draft }));
    },
    section: (
      <CrmCustomFieldInputs
        fields={fields}
        draft={state.draft}
        isLoading={isWaiting}
        isError={isError && !isReady}
        onRetry={retry}
        onChange={(key, value) => setState((current) => ({ ...current, draft: { ...current.draft, [key]: value } }))}
      />
    ),
  };
}

/** Explains a half-finished save. The form stays open on the saved record, so trying again never makes a copy. */
export function customFieldsSaveError(recordName: string, error: unknown) {
  const reason = error instanceof Error && error.message ? error.message.replace(/\.?$/, ".") : "Something went wrong.";
  return `The ${recordName} was saved, but “More details” was not. ${reason} Fix this and save again.`;
}
