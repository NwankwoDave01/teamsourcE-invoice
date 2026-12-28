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
  { value: "B2B", label: "Sale to a business" },
  { value: "B2C", label: "Sale to a person" },
  { value: "B2G", label: "Sale to a government body" },
  { value: "G2B", label: "Government selling to a business" },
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

/** Exact code first, then names and codes that start with the words typed, then whole words, then the rest. */
export function searchOptions<T extends PickerOption>(options: readonly T[], search: string): T[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return options.slice(0, OPTIONS_SHOWN);
  const typed = words.join(" ");
  // "rice" should find rice before "liquorice".
  const starts = words.map((word) => new RegExp(`(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  const rank = (option: T) => {
    const code = option.code.toLowerCase();
    const label = option.label.toLowerCase();
    if (code === typed || label === typed) return 0;
    if (code.startsWith(typed) || label.startsWith(typed)) return 1;
    if (starts.every((start) => start.test(label))) return 2;
    return words.every((word) => code.includes(word) || label.includes(word)) ? 3 : 4;
  };
  return options.map((option) => ({ option, order: rank(option) }))
    .filter(({ order }) => order < 4)
    .sort((a, b) => a.order - b.order)
    .slice(0, OPTIONS_SHOWN)
    .map(({ option }) => option);
}

/** Everyday words NRS writes another way, with the start of the codes they belong to. Only ever a suggestion. */
const EVERYDAY_WORDS: Record<string, string[]> = {
  laptop: ["8471.30"], computer: ["8471", "6202", "6201"], phone: ["8517.13", "8517.14"], tv: ["8528"], fridge: ["8418"], generator: ["8502"],
  car: ["8703"], tyre: ["4011"], petrol: ["2710.12"], diesel: ["2710.19"], solar: ["8541.43"], medicine: ["3004"], drug: ["3004"],
  shoe: ["6403", "6404", "6402", "6405"], software: ["6201", "5820"], website: ["6201", "6312"], app: ["6201"], consulting: ["7020"],
  delivery: ["4923", "5320"], haulage: ["4923"], logistics: ["4923", "5229"], lawyer: ["6910"], salon: ["9602"], training: ["8549"], hotel: ["5510"],
};

const FILLER = new Set(["and", "for", "the", "with", "from", "within", "per", "kg"]);

/** Codes that could fit an item's name: everyday words first, then the codes sharing most whole words with it. */
export function suggestCodes<T extends PickerOption>(options: readonly T[], name: string): T[] {
  const words = [...new Set((name.toLowerCase().match(/[a-z]+/g) ?? [])
    .map((word) => word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word))]
    .filter((word) => EVERYDAY_WORDS[word] || (word.length > 2 && !FILLER.has(word)));
  if (!words.length) return [];
  const prefixes = words.flatMap((word) => EVERYDAY_WORDS[word] ?? []);
  const tests = words.map((word) => new RegExp(`(^|[^a-z])${word}(s|es)?($|[^a-z])`));
  return options.map((option) => {
    const label = option.label.toLowerCase();
    const at = prefixes.findIndex((prefix) => option.code.startsWith(prefix));
    return { option, score: (at < 0 ? 0 : 100 - at) + tests.filter((test) => test.test(label)).length };
  }).filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, OPTIONS_SHOWN)
    .map(({ option }) => option);
}

/** Everyday units, shown before the other 2,000 or so on the NRS list. */
const EVERYDAY_UNITS = ["EA", "H87", "XBG", "XCT", "XBX", "XPK", "XBO", "X3H", "KGM", "GRM", "TNE", "LTR", "MTR", "HUR", "DAY", "WEE", "MON", "ANN", "E51", "SET"];

export function unitsForPicking<T extends PickerOption>(units: readonly T[]): T[] {
  const order = new Map(EVERYDAY_UNITS.map((code, index) => [code, index]));
  const place = (unit: T) => order.get(unit.code) ?? EVERYDAY_UNITS.length;
  return units.map((unit) => ({ ...unit, label: capitalise(unit.label) })).sort((a, b) => place(a) - place(b));
}

/** "per bag", but "each" rather than "per each". */
export const perUnit = (unit: string) => unit.toLowerCase() === "each" ? "each" : `per ${unit.toLowerCase()}`;

export const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** NRS writes goods as "Cereals; rice, broken". Shows the item first and the group below it. */
export function readableCode(option: PickerOption): { name: string; group: string | null } {
  const at = option.label.indexOf("; ");
  return at < 0 ? { name: option.label, group: null }
    : { name: capitalise(option.label.slice(at + 2)), group: option.label.slice(0, at) };
}
