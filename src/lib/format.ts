import Decimal from "decimal.js";

export const formatNGN = (n: number) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 }).format(n);

export const formatCurrency = (n: number | string, currency: string = "NGN", decimals: number = 2) => {
  const code = (currency || "NGN").toUpperCase().trim();
  // Preserve large PostgreSQL NUMERIC strings; Intl.NumberFormat accepts a
  // Number and would silently round values beyond Number.MAX_SAFE_INTEGER.
  try {
    const decimal = new Decimal(n);
    const places = Math.max(decimals, decimal.decimalPlaces());
    const fixed = decimal.toFixed(places);
    const [whole, fraction] = fixed.split(".");
    const wholeParts = new Intl.NumberFormat("en-NG", { maximumFractionDigits: 0 }).formatToParts(BigInt(whole));
    const currencyParts = new Intl.NumberFormat("en-NG", {
      style: "currency", currency: code, minimumFractionDigits: 0, maximumFractionDigits: 0,
    }).formatToParts(0);
    const groupedWhole = wholeParts.map((part) => part.value).join("");
    const numeric = fraction ? `${groupedWhole}${new Intl.NumberFormat("en-NG", { style: "decimal", minimumFractionDigits: places, maximumFractionDigits: places }).formatToParts(0).find((part) => part.type === "decimal")?.value ?? "."}${fraction}` : groupedWhole;
    const negative = decimal.isNegative();
    return currencyParts.map((part) => {
      if (part.type === "integer" || part.type === "group" || part.type === "decimal" || part.type === "fraction") return "";
      if (part.type === "literal" && negative) return part.value;
      return part.value;
    }).join("").replace(/^\s+|\s+$/g, "") + (negative ? "-" : "") + numeric;
  } catch {
    return `${code} ${String(n)}`;
  }
};

export const formatNumber = (n: number) =>
  new Intl.NumberFormat("en-NG").format(n);

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
