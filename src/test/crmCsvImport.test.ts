import { describe, expect, it } from "vitest";
import { defaultCsvMapping, mapCsvRows, parseCsv } from "@/lib/crm/csvImport";

describe("CRM CSV import", () => {
  it("keeps quoted commas, doubled quotes and line breaks inside cells", () => {
    const { headers, rows } = parseCsv('\uFEFFName,Company,Notes\r\n"Obi, Ada","Acme ""West"" Ltd","line 1\nline 2"\r\n\r\nTunde,,\n');
    expect(headers).toEqual(["Name", "Company", "Notes"]);
    expect(rows).toEqual([["Obi, Ada", 'Acme "West" Ltd', "line 1\nline 2"], ["Tunde", "", ""]]);
  });

  it("returns no rows for an empty or header-only file", () => {
    expect(parseCsv("").rows).toEqual([]);
    expect(parseCsv("Name,Email\n").rows).toEqual([]);
  });

  it("does not map a company column over the person's name", () => {
    const headers = ["Company Name", "Full Name", "E-mail", "Phone", "Phone 2", "Colour"];
    const mapping = defaultCsvMapping(headers);
    expect(mapping).toEqual({ "Company Name": "business_name", "Full Name": "full_name", "E-mail": "email", Phone: "phone", "Phone 2": "ignore", Colour: "ignore" });
    expect(mapCsvRows(headers, [["Acme", "Ada", "", "080", "081", "red"]], mapping)).toEqual([{ business_name: "Acme", full_name: "Ada", phone: "080" }]);
  });
});
