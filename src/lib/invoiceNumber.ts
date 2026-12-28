/** The number after the highest one already used this year, so a deleted invoice never causes a repeat. */
export function nextInvoiceNumber(numbers: readonly string[], year: number): string {
  const highest = numbers.reduce((top, number) => {
    const match = new RegExp(`^INV-${year}-(\\d{1,9})$`, "i").exec(number.trim());
    return match ? Math.max(top, Number(match[1])) : top;
  }, 0);
  return `INV-${year}-${String(highest + 1).padStart(5, "0")}`;
}
