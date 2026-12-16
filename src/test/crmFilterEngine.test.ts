import { describe, expect, it, vi } from "vitest";
import {
  applyCrmFilterQuery,
  escapeIlikeValue,
  escapePostgrestLiteral,
  parseSavedFilterConfig,
  resolveDateRange,
  validateCondition,
  validateFilterConfig,
} from "@/lib/crm/filterEngine";
import {
  CRM_MODULE_REGISTRY,
  sanitizeColumnsForModule,
  sanitizeSortForModule,
} from "@/lib/crm/filterRegistry";

function createMockQuery() {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const q: Record<string, unknown> = {};
  for (const method of ["eq", "neq", "ilike", "not", "gt", "gte", "lt", "lte", "in", "is", "or", "order"]) {
    q[method] = vi.fn((...args: unknown[]) => {
      calls.push({ method, args });
      return q;
    });
  }
  return { q, calls };
}

describe("CRM advanced filter engine", () => {
  it("validates field/operator compatibility and rejects invalid fields or operators", () => {
    const leadFields = CRM_MODULE_REGISTRY.leads.fields;

    expect(validateCondition({ field: "full_name", operator: "contains", value: "Ada" }, leadFields)).toBeNull();
    expect(validateCondition({ field: "unknown_col", operator: "is", value: "x" }, leadFields)).toMatch(/Unknown field/);
    expect(validateCondition({ field: "full_name", operator: "gt", value: "10" }, leadFields)).toMatch(/not supported/);
    expect(validateCondition({ field: "full_name", operator: "is_empty" }, leadFields)).toMatch(/not supported/);
    expect(validateCondition({ field: "full_name", operator: "contains", value: "   " }, leadFields)).toMatch(/Enter a value/);
    expect(validateFilterConfig({ version: 1, match: "all", conditions: [null] } as never, leadFields)).toEqual({
      valid: false,
      errors: ["Malformed filter condition."],
    });
  });

  it("validates numeric and date between ranges", () => {
    const dealFields = CRM_MODULE_REGISTRY.deals.fields;

    expect(validateCondition({ field: "amount", operator: "between", value: { from: 100, to: 500 } }, dealFields)).toBeNull();
    expect(validateCondition({ field: "amount", operator: "between", value: { from: 500, to: 100 } }, dealFields)).toMatch(/cannot exceed/);
    expect(validateCondition({ field: "expected_close_date", operator: "between", value: { from: "2026-05-10", to: "2026-05-01" } }, dealFields)).toMatch(/cannot be after/);
    expect(validateCondition({ field: "expected_close_date", operator: "is_overdue" }, dealFields)).toBeNull();
  });

  it("escapes ILIKE wildcards and PostgREST literals safely", () => {
    expect(escapeIlikeValue("100%_test\\path")).toBe("100\\%\\_test\\\\path");
    expect(escapePostgrestLiteral('Acme, "Corp" (NG)')).toBe('"Acme, \\"Corp\\" (NG)"');
  });

  it("compiles ALL (AND) conditions with search and validated sort", () => {
    const { q, calls } = createMockQuery();
    applyCrmFilterQuery(q, CRM_MODULE_REGISTRY.leads, {
      search: "50%_off",
      filters: {
        version: 1,
        match: "all",
        conditions: [
          { field: "status", operator: "is", value: "Qualified" },
          { field: "business_name", operator: "contains", value: "Lagos" },
          { field: "follow_up_at", operator: "is_empty" },
        ],
      },
      sort: { field: "full_name", direction: "asc" },
    });

    expect(calls[0].method).toBe("or");
    expect(String(calls[0].args[0])).toContain("50\\\\%\\\\_off");
    expect(calls).toContainEqual({ method: "eq", args: ["status", "Qualified"] });
    expect(calls).toContainEqual({ method: "ilike", args: ["business_name", "%Lagos%"] });
    expect(calls).toContainEqual({ method: "is", args: ["follow_up_at", null] });
    expect(calls).toContainEqual({ method: "order", args: ["full_name", { ascending: true }] });
    expect(calls[calls.length - 1]).toEqual({ method: "order", args: ["id", { ascending: true }] });
  });

  it("compiles ANY (OR) conditions safely into a single PostgREST .or() clause", () => {
    const { q, calls } = createMockQuery();
    applyCrmFilterQuery(q, CRM_MODULE_REGISTRY.contacts, {
      filters: {
        version: 1,
        match: "any",
        conditions: [
          { field: "is_primary", operator: "is_true" },
          { field: "department", operator: "is", value: "Finance, Ops" },
        ],
      },
    });

    expect(calls[0].method).toBe("or");
    expect(calls[0].args[0]).toBe('is_primary.is.true,department.eq."Finance, Ops"');
  });

  it("resolves relative date operators deterministically", () => {
    const now = new Date("2026-06-17T12:00:00.000Z"); // Wednesday
    expect(resolveDateRange("today", undefined, now).exact).toBe("2026-06-17");
    expect(resolveDateRange("yesterday", undefined, now).exact).toBe("2026-06-16");
    expect(resolveDateRange("tomorrow", undefined, now).exact).toBe("2026-06-18");
    expect(resolveDateRange("this_month", undefined, now, "UTC")).toEqual({
      start: "2026-06-01T00:00:00.000Z",
      end: "2026-06-30T23:59:59.999Z",
    });
  });

  it("uses local calendar-day values for DATE fields in timezone-based month filters", () => {
    const { q, calls } = createMockQuery();
    applyCrmFilterQuery(q, CRM_MODULE_REGISTRY.deals, {
      filters: {
        version: 1,
        match: "all",
        conditions: [{ field: "expected_close_date", operator: "this_month" }],
      },
      now: new Date("2026-06-17T23:30:00.000Z"),
      timeZone: "Africa/Lagos",
    });

    expect(calls).toContainEqual({ method: "gte", args: ["expected_close_date", "2026-06-01"] });
    expect(calls).toContainEqual({ method: "lte", args: ["expected_close_date", "2026-06-30"] });
  });

  it("excludes completed activities from overdue filters", () => {
    const { q, calls } = createMockQuery();
    applyCrmFilterQuery(q, CRM_MODULE_REGISTRY.activities, {
      filters: { version: 1, match: "all", conditions: [{ field: "due_at", operator: "is_overdue" }] },
      now: new Date("2026-06-17T12:00:00.000Z"),
      timeZone: "UTC",
    });
    expect(calls).toContainEqual({ method: "is", args: ["completed_at", null] });
  });

  it("rejects malformed saved filter JSON and preserves locked columns & valid sort", () => {
    const leadFields = CRM_MODULE_REGISTRY.leads.fields;
    expect(parseSavedFilterConfig(null, leadFields)).toBeNull();
    expect(parseSavedFilterConfig({ version: 2, match: "all", conditions: [] }, leadFields)).toBeNull();
    expect(parseSavedFilterConfig({ version: 1, match: "all", conditions: [{ field: "evil_sql", operator: "is", value: "1" }] }, leadFields)).toBeNull();
    expect(parseSavedFilterConfig({ version: 1, match: "all", conditions: [null] }, leadFields)).toBeNull();

    const valid = parseSavedFilterConfig(
      { version: 1, match: "all", conditions: [{ field: "status", operator: "is_any_of", value: ["New", "Qualified"] }] },
      leadFields
    );
    expect(valid).not.toBeNull();
    expect(validateFilterConfig(valid!, leadFields)).toEqual({ valid: true });

    expect(sanitizeColumnsForModule("leads", ["source", "bogus"])).toEqual(["full_name", "source"]);
    expect(sanitizeSortForModule("leads", { field: "bogus", direction: "asc" })).toEqual({ field: "created_at", direction: "desc" });
  });
});
