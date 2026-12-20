import { describe, expect, it } from "vitest";
import { CRM_MODULE_REGISTRY } from "@/lib/crm/filterRegistry";
import { validateFilterConfig } from "@/lib/crm/filterEngine";

describe("CRM Phase 3 searchable filters and system presets", () => {
  it("exposes activity facets in the lead, contact and deal filter categories", () => {
    for (const moduleKey of ["leads", "contacts", "deals"] as const) {
      const fields = CRM_MODULE_REGISTRY[moduleKey].fields;
      const relatedActivityFields = fields.filter((field) => field.group === "Related activities");
      expect(relatedActivityFields.map((field) => field.key)).toEqual(expect.arrayContaining([
        "related_activity_count",
        "open_activity_count",
        "overdue_activity_count",
        "has_open_activity",
        "has_overdue_activity",
        "next_activity_due_at",
        "last_activity_at",
        "last_activity_type",
      ]));
    }
  });

  it("provides stable, module-specific presets for common follow-up work", () => {
    const expected: Record<keyof typeof CRM_MODULE_REGISTRY, string[]> = {
      leads: ["std:leads:new", "std:leads:overdue-follow-ups", "std:leads:no-activity", "std:leads:overdue-activity"],
      contacts: ["std:contacts:primary", "std:contacts:no-activity", "std:contacts:overdue-activity"],
      deals: ["std:deals:no-activity", "std:deals:overdue-activity", "std:deals:open-activity"],
      activities: ["std:activities:open", "std:activities:overdue", "std:activities:my-open"],
    };

    for (const [moduleKey, requiredIds] of Object.entries(expected) as [keyof typeof CRM_MODULE_REGISTRY, string[]][]) {
      const views = CRM_MODULE_REGISTRY[moduleKey].standardViews;
      const ids = views.map((view) => view.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids).toEqual(expect.arrayContaining(requiredIds));
      for (const id of requiredIds) {
        const view = views.find((candidate) => candidate.id === id);
        expect(view).toBeTruthy();
        const config = view!.buildFilters("00000000-0000-4000-8000-000000000001");
        const validation = validateFilterConfig(config, CRM_MODULE_REGISTRY[moduleKey].fields);
        expect(validation.valid).toBe(true);
      }
    }
  });
});
