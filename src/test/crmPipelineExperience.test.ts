import { describe, expect, it } from "vitest";
import { buildStageChecklistItems, formatStageAge, getMissingStageRequiredFields } from "@/lib/crm/pipelineExperience";

describe("CRM pipeline experience helpers", () => {
  it("formats stage age with a stable, readable day value", () => {
    expect(formatStageAge(0)).toBe("Under 1 day in stage");
    expect(formatStageAge(1)).toBe("1 day in stage");
    expect(formatStageAge(12.9)).toBe("12 days in stage");
    expect(formatStageAge(-4)).toBe("Under 1 day in stage");
    expect(formatStageAge(null)).toBe("Age unavailable");
    expect(formatStageAge("not-a-number")).toBe("Age unavailable");
  });

  it("reports only required deal fields which are actually missing", () => {
    expect(getMissingStageRequiredFields(
      { contact_id: null, description: "  ", expected_close_date: "2026-12-31" },
      ["contact_id", "description", "expected_close_date"],
    )).toEqual(["Primary contact", "Description / next step"]);
    expect(getMissingStageRequiredFields(
      { contact_id: "contact-1", description: "Discovery complete", expected_close_date: "2026-12-31" },
      ["contact_id", "description", "expected_close_date"],
    )).toEqual([]);
    expect(getMissingStageRequiredFields(
      { contact_id: null, description: null, expected_close_date: null },
      ["unknown_field"],
    )).toEqual([]);
  });

  it("builds stable unique checklist keys and caps the checklist at ten items", () => {
    expect(buildStageChecklistItems(["Confirm budget", "Confirm budget", "Agree next meeting!"])).toEqual([
      { key: "confirm-budget", label: "Confirm budget" },
      { key: "agree-next-meeting", label: "Agree next meeting!" },
    ]);
    expect(buildStageChecklistItems(Array.from({ length: 12 }, (_, index) => `Step ${index + 1}`))).toHaveLength(10);
    expect(buildStageChecklistItems(["!!!", "   "])).toEqual([]);
  });
});
