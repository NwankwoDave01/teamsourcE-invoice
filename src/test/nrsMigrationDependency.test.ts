import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const nrsSchemaMigration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20260428120000_nrs_einvoicing_layer.sql"),
  "utf8",
);
const nrsHardeningMigration = readFileSync(
  resolve(process.cwd(), "supabase/migrations/20260825134858_harden_nrs_sI_function_security_and_readiness.sql"),
  "utf8",
);

describe("NRS migration dependencies", () => {
  it("creates complete validator functions with safe search paths before hardening alters them", () => {
    const validators = [
      "nrs_validate_customer",
      "nrs_validate_company",
      "nrs_validate_invoice_line",
    ];

    for (const name of validators) {
      expect(nrsSchemaMigration).toMatch(
        new RegExp(
          `CREATE OR REPLACE FUNCTION public\\.${name}\\(\\)[\\s\\S]*?RETURNS trigger[\\s\\S]*?SET search_path = public[\\s\\S]*?AS \\$\\$[\\s\\S]*?END;[\\s\\S]*?\\$\\$;`,
        ),
      );
      expect(nrsHardeningMigration).toContain(
        `ALTER FUNCTION public.${name}() SET search_path = public;`,
      );
    }
  });

  it("attaches each validator to its intended table", () => {
    expect(nrsSchemaMigration).toMatch(
      /CREATE TRIGGER trg_nrs_validate_company[\s\S]*?ON public\.companies[\s\S]*?EXECUTE FUNCTION public\.nrs_validate_company\(\)/,
    );
    expect(nrsSchemaMigration).toMatch(
      /CREATE TRIGGER trg_nrs_validate_customer[\s\S]*?ON public\.customers[\s\S]*?EXECUTE FUNCTION public\.nrs_validate_customer\(\)/,
    );
    expect(nrsSchemaMigration).toMatch(
      /CREATE TRIGGER trg_nrs_validate_line[\s\S]*?ON public\.invoice_lines[\s\S]*?EXECUTE FUNCTION public\.nrs_validate_invoice_line\(\)/,
    );
  });
});
