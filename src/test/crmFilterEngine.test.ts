import { describe, expect, it, vi } from "vitest";
import {
  applyCrmFilterQuery,
  compileNestedFilterExpression,
  countFilterGroups,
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

  it("supports nested ALL/ANY groups and compiles them into grouped PostgREST logic", () => {
    const nested = {
      version: 2 as const,
      match: "all" as const,
      conditions: [{ field: "amount", operator: "gt" as const, value: 500000 }],
      groups: [{
        id: "related-record-group",
        match: "any" as const,
        conditions: [
          { field: "account_city", operator: "contains" as const, value: "Lagos" },
          { field: "contact_email", operator: "is_not_empty" as const },
        ],
      }],
    };
    const fields = CRM_MODULE_REGISTRY.deals.fields;
    expect(validateFilterConfig(nested, fields)).toEqual({ valid: true });
    expect(compileNestedFilterExpression(nested, fields)).toBe(
      'and(amount.gt.500000,or(account_city.ilike."%Lagos%",and(contact_email.not.is.null,contact_email.neq."")))'
    );

    const { q, calls } = createMockQuery();
    applyCrmFilterQuery(q, CRM_MODULE_REGISTRY.deals, { filters: nested });
    expect(calls).toContainEqual({
      method: "or",
      args: ['and(amount.gt.500000,or(account_city.ilike."%Lagos%",and(contact_email.not.is.null,contact_email.neq."")))'],
    });
  });

  it("registers existing related account attributes for contacts, deals and activities", () => {
    const expected = {
      contacts: ["account_status", "account_buyer_type", "account_lga", "account_country_code"],
      deals: ["account_status", "account_buyer_type", "account_lga", "account_country_code"],
      activities: ["customer_status", "customer_buyer_type", "customer_lga", "customer_country_code"],
    } as const;
    for (const [moduleKey, keys] of Object.entries(expected) as Array<[keyof typeof expected, readonly string[]]>) {
      const fieldKeys = CRM_MODULE_REGISTRY[moduleKey].fields.map((field) => field.key);
      for (const key of keys) expect(fieldKeys).toContain(key);
    }
    expect(CRM_MODULE_REGISTRY.contacts.fields.find((field) => field.key === "account_status")?.options?.map((option) => option.value)).toEqual(["Active", "Invited", "Disabled"]);
    expect(CRM_MODULE_REGISTRY.deals.fields.find((field) => field.key === "account_buyer_type")?.options?.map((option) => option.value)).toEqual(["business", "individual", "government", "foreign"]);
  });

  it("combines global search with nested filters without dropping either OR clause", () => {
    const nested = {
      version: 2 as const,
      match: "all" as const,
      conditions: [{ field: "amount", operator: "gt" as const, value: 500000 }],
      groups: [{
        match: "any" as const,
        conditions: [
          { field: "account_city", operator: "contains" as const, value: "Lagos" },
          { field: "contact_email", operator: "is_not_empty" as const },
        ],
      }],
    };
    const { q, calls } = createMockQuery();
    applyCrmFilterQuery(q, CRM_MODULE_REGISTRY.deals, { search: "Acme", filters: nested });
    const orCalls = calls.filter((call) => call.method === "or");
    expect(orCalls).toHaveLength(2);
    expect(String(orCalls[0].args[0])).toContain('account_name.ilike."%Acme%"');
    expect(orCalls[1].args[0]).toBe(compileNestedFilterExpression(nested, CRM_MODULE_REGISTRY.deals.fields));
  });

  it("rejects empty, over-deep and oversized nested filter groups", () => {
    const fields = CRM_MODULE_REGISTRY.deals.fields;
    const eightGroups = {
      version: 2 as const,
      match: "all" as const,
      conditions: [],
      groups: Array.from({ length: 8 }, (_value, index) => ({
        id: String(index),
        match: "all" as const,
        conditions: [{ field: "title", operator: "contains" as const, value: String(index) }],
      })),
    };
    expect(countFilterGroups(eightGroups)).toBe(8);
    expect(validateFilterConfig(eightGroups, fields).valid).toBe(true);
    const nineGroups = {
      ...eightGroups,
      groups: [...eightGroups.groups, { match: "all" as const, conditions: [{ field: "title", operator: "contains" as const, value: "ninth" }] }],
    };
    expect(countFilterGroups(nineGroups)).toBe(9);
    expect(validateFilterConfig(nineGroups, fields).valid).toBe(false);
    expect(validateFilterConfig({
      version: 2, match: "all", conditions: [], groups: [{ match: "any", conditions: [] }],
    } as never, fields).valid).toBe(false);

    const tooDeep = {
      version: 2 as const, match: "all" as const, conditions: [],
      groups: [{ match: "all" as const, conditions: [], groups: [{ match: "all" as const, conditions: [], groups: [{ match: "all" as const, conditions: [], groups: [{ match: "all" as const, conditions: [{ field: "title", operator: "contains" as const, value: "x" }] }] }] }] }],
    };
    expect(validateFilterConfig(tooDeep, fields).valid).toBe(false);
    expect(parseSavedFilterConfig({ version: 1, match: "all", conditions: [{ field: "title", operator: "contains", value: "legacy" }] }, fields)?.version).toBe(1);
    expect(parseSavedFilterConfig({ version: 2, match: "all", conditions: [], groups: [{ match: "all", conditions: [{ field: "unknown", operator: "is", value: "x" }] }] }, fields)).toBeNull();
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

  it("uses the next local midnight for timestamp after filters and preserves DATE semantics", () => {
    const now = new Date("2026-06-17T12:00:00.000Z");
    const timestampQuery = createMockQuery();
    applyCrmFilterQuery(timestampQuery.q, CRM_MODULE_REGISTRY.leads, {
      filters: {
        version: 1,
        match: "all",
        conditions: [{ field: "follow_up_at", operator: "after", value: "2026-06-17" }],
      },
      now,
      timeZone: "Africa/Lagos",
    });

    expect(timestampQuery.calls).toContainEqual({
      method: "gte",
      args: ["follow_up_at", "2026-06-17T23:00:00.000Z"],
    });
    expect(timestampQuery.calls).not.toContainEqual({
      method: "gt",
      args: ["follow_up_at", "2026-06-17T23:00:00.000Z"],
    });

    const dateQuery = createMockQuery();
    applyCrmFilterQuery(dateQuery.q, CRM_MODULE_REGISTRY.deals, {
      filters: {
        version: 1,
        match: "all",
        conditions: [{ field: "expected_close_date", operator: "after", value: "2026-06-17" }],
      },
      now,
      timeZone: "Africa/Lagos",
    });
    expect(dateQuery.calls).toContainEqual({
      method: "gt",
      args: ["expected_close_date", "2026-06-17"],
    });

    const nestedTimestamp = compileNestedFilterExpression({
      match: "all",
      conditions: [{ field: "follow_up_at", operator: "after", value: "2026-06-17" }],
    }, CRM_MODULE_REGISTRY.leads.fields, now, "Africa/Lagos");
    expect(nestedTimestamp).toBe('follow_up_at.gte."2026-06-17T23:00:00.000Z"');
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
    expect(parseSavedFilterConfig({ version: 1, match: "all", conditions: [] }, leadFields)).toMatchObject({ version: 1, match: "all", conditions: [] });
    expect(validateFilterConfig({ version: 2, match: "all", conditions: [] }, leadFields).valid).toBe(false);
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
