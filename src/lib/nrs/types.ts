import type { StrictIssue } from "../../../supabase/functions/_shared/strictValidators";

export type NrsValidationIssue = StrictIssue;

export interface NrsBuildResult {
  /** The request that would be sent. Null while something still has to be corrected. */
  payload: Record<string, unknown> | null;
  issues: NrsValidationIssue[];
}
