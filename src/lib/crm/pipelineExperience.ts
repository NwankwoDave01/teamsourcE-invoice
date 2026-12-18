import type {
  CrmBoardCardField,
  CrmDealSearchRow,
  CrmPipelineStageChecklistItem,
  CrmStageRequiredField,
} from "@/integrations/supabase/appSchema";

export type {
  CrmBoardCardField,
  CrmPipelineBoardPreference,
  CrmPipelineStageChecklistItem,
  CrmPipelineStageRequirement,
  CrmDealStageAgeingMetric,
  CrmStageRequiredField,
} from "@/integrations/supabase/appSchema";

export const DEFAULT_CRM_BOARD_CARD_FIELDS: CrmBoardCardField[] = [
  "account_name",
  "amount",
  "owner_id",
  "expected_close_date",
  "stage_age_days",
];

export const CRM_BOARD_CARD_FIELD_OPTIONS: { key: CrmBoardCardField; label: string }[] = [
  { key: "account_name", label: "Account" },
  { key: "contact_name", label: "Primary contact" },
  { key: "amount", label: "Deal value" },
  { key: "owner_id", label: "Deal owner" },
  { key: "expected_close_date", label: "Expected close date" },
  { key: "description", label: "Description / next step" },
  { key: "created_at", label: "Created date" },
  { key: "stage_age_days", label: "Time in current stage" },
];

export const CRM_STAGE_REQUIRED_FIELD_OPTIONS: { key: CrmStageRequiredField; label: string }[] = [
  { key: "contact_id", label: "Primary contact" },
  { key: "description", label: "Description / next step" },
  { key: "expected_close_date", label: "Expected close date" },
];

const REQUIRED_FIELD_LABELS: Record<CrmStageRequiredField, string> = {
  contact_id: "Primary contact",
  description: "Description / next step",
  expected_close_date: "Expected close date",
};

export function getMissingStageRequiredFields(
  deal: Pick<CrmDealSearchRow, "contact_id" | "description" | "expected_close_date">,
  requiredFields: readonly string[],
): string[] {
  return requiredFields.flatMap((field) => {
    if (field === "contact_id" && !deal.contact_id) return [REQUIRED_FIELD_LABELS.contact_id];
    if (field === "description" && !deal.description?.trim()) return [REQUIRED_FIELD_LABELS.description];
    if (field === "expected_close_date" && !deal.expected_close_date) return [REQUIRED_FIELD_LABELS.expected_close_date];
    return [];
  });
}

export function formatStageAge(days: number | string | null | undefined): string {
  if (days === null || days === undefined || days === "") return "Age unavailable";
  const value = Number(days);
  if (!Number.isFinite(value)) return "Age unavailable";
  const wholeDays = Math.max(0, Math.floor(value));
  if (wholeDays === 0) return "Under 1 day in stage";
  return `${wholeDays} ${wholeDays === 1 ? "day" : "days"} in stage`;
}

export function buildStageChecklistItems(labels: string[]): CrmPipelineStageChecklistItem[] {
  const seen = new Set<string>();
  return labels
    .map((label) => label.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .slice(0, 10)
    .flatMap((label) => {
      const key = label
        .normalize("NFKD")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60);
      if (!key || seen.has(key)) return [];
      seen.add(key);
      return [{ key, label: label.slice(0, 140) }];
    });
}
