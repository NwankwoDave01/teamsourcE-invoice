import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20261226090000_crm_phase9_standard_module_custom_fields.sql"),
  "utf8",
);

describe("custom fields on leads, contacts and deals migration", () => {
  it("keeps the values table out of direct browser reach", () => {
    expect(sql).toContain("ALTER TABLE public.crm_record_custom_values ENABLE ROW LEVEL SECURITY;");
    expect(sql).toContain("REVOKE ALL ON public.crm_record_custom_values FROM PUBLIC, anon, authenticated;");
    expect(sql).not.toMatch(/GRANT [^;]*ON public\.crm_record_custom_values TO[^;]*authenticated/);
  });

  it("does not alter or remove existing record tables, or touch money and tax tables", () => {
    const altered = [...sql.matchAll(/ALTER TABLE (\S+)/g)].map((match) => match[1]);
    expect(new Set(altered)).toEqual(new Set(["public.crm_record_custom_values", "public.crm_custom_modules"]));
    expect(sql).not.toMatch(/DROP (TABLE|COLUMN|POLICY)|TRUNCATE/i);
    expect(sql).not.toMatch(/public\.(invoices|invoice_lines|customers|accounting_\w+|nrs_\w+)/);
  });

  it("pins the search path of every function", () => {
    const functions = sql.match(/CREATE (OR REPLACE )?FUNCTION/g) ?? [];
    expect(sql.match(/SET search_path/gi) ?? []).toHaveLength(functions.length);
  });
});
