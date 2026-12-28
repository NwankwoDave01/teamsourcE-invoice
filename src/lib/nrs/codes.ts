// Choices shown on the invoice and product forms.

/** Common units, used until the full NRS list has been loaded. */
export const UNIT_CODE_OPTIONS: { code: string; label: string }[] = [
  { code: "EA", label: "Each" },
  { code: "PCE", label: "Piece" },
  { code: "KGM", label: "Kilogram" },
  { code: "GRM", label: "Gram" },
  { code: "LTR", label: "Litre" },
  { code: "MTR", label: "Metre" },
  { code: "MTQ", label: "Cubic metre" },
  { code: "MTK", label: "Square metre" },
  { code: "BX", label: "Box" },
  { code: "CT", label: "Carton" },
  { code: "PK", label: "Pack" },
  { code: "BG", label: "Bag" },
  { code: "BO", label: "Bottle" },
  { code: "HUR", label: "Hour" },
  { code: "DAY", label: "Day" },
  { code: "MON", label: "Month" },
  { code: "ANN", label: "Year" },
  { code: "SET", label: "Set" },
  { code: "ROL", label: "Roll" },
  { code: "TNE", label: "Tonne" },
];

export const TRANSACTION_TYPE_OPTIONS: { value: "B2B" | "B2C" | "B2G" | "G2B"; label: string }[] = [
  { value: "B2B", label: "B2B — Business to business" },
  { value: "B2C", label: "B2C — Business to consumer" },
  { value: "B2G", label: "B2G — Business to government" },
  { value: "G2B", label: "G2B — Government to business" },
];

/** The usual transaction type for each kind of customer. The form lets people change it. */
export function transactionTypeFor(buyerType: string | null | undefined): string {
  if (buyerType === "individual") return "B2C";
  return buyerType === "government" ? "B2G" : "B2B";
}

export function unitText(units: readonly { code: string; label: string }[], code: string): string {
  const label = units.find((unit) => unit.code === code)?.label;
  return label ? `${label} (${code})` : code;
}

export interface PickerOption {
  code: string;
  label: string;
}

export const OPTIONS_SHOWN = 100;

/** Exact code first, then names and codes that start with the words typed, then the rest. */
export function searchOptions<T extends PickerOption>(options: readonly T[], search: string): T[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return options.slice(0, OPTIONS_SHOWN);
  const typed = words.join(" ");
  const rank = (option: T) => {
    const code = option.code.toLowerCase();
    const label = option.label.toLowerCase();
    if (code === typed || label === typed) return 0;
    if (code.startsWith(typed) || label.startsWith(typed)) return 1;
    return words.every((word) => code.includes(word) || label.includes(word)) ? 2 : 3;
  };
  return options.map((option) => ({ option, order: rank(option) }))
    .filter(({ order }) => order < 3)
    .sort((a, b) => a.order - b.order)
    .slice(0, OPTIONS_SHOWN)
    .map(({ option }) => option);
}
