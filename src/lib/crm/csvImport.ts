export const MAX_IMPORT_ROWS = 500;

/** RFC 4180 parser: quoted commas, doubled quotes and line breaks inside quotes are preserved. */
export function parseCsv(text: string): { headers: string[]; rows: string[][] } {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");

  const endCell = () => {
    record.push(cell.trim());
    cell = "";
  };
  const endRecord = () => {
    endCell();
    if (record.some(Boolean)) records.push(record);
    record = [];
  };

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (char === ",") endCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[i + 1] === "\n") i += 1;
      endRecord();
    } else cell += char;
  }
  endRecord();

  const [headers = [], ...rows] = records;
  return { headers, rows };
}

/** Maps each target field to at most one column, so "Company Name" cannot overwrite "Full Name". */
export function defaultCsvMapping(headers: string[]): Record<string, string> {
  const patterns: Array<[string, RegExp]> = [
    ["email", /e-?mail/],
    ["phone", /phone|mobile|tel/],
    ["job_title", /job|title|position/],
    ["tin", /\btin\b|tax/],
    ["source", /source/],
    ["notes", /note|comment/],
    ["business_name", /company|business|account|organi[sz]ation/],
    ["full_name", /name|contact/],
  ];
  const used = new Set<string>();
  return Object.fromEntries(headers.map((header) => {
    const field = patterns.find(([, pattern]) => pattern.test(header.toLowerCase()))?.[0];
    if (!field || used.has(field)) return [header, "ignore"];
    used.add(field);
    return [header, field];
  }));
}

export function mapCsvRows(headers: string[], rows: string[][], mapping: Record<string, string>): Array<Record<string, string>> {
  return rows.map((row) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      const field = mapping[header];
      if (field && field !== "ignore" && row[index]) record[field] = row[index];
    });
    return record;
  });
}
