import { describe, expect, it } from "vitest";
import {
  clampCrmPage,
  getCrmPageCount,
  getCrmPageRange,
  normalizeCrmPage,
  normalizeCrmPageSize,
} from "@/lib/crm/pagination";

describe("CRM server pagination helpers", () => {
  it("uses one-based page numbers and zero-based inclusive Supabase ranges", () => {
    expect(getCrmPageRange(1, 25)).toEqual({ from: 0, to: 24 });
    expect(getCrmPageRange(2, 25)).toEqual({ from: 25, to: 49 });
    expect(getCrmPageRange(4, 10)).toEqual({ from: 30, to: 39 });
  });

  it("normalizes invalid page values and unsupported page sizes", () => {
    expect(normalizeCrmPage(0)).toBe(1);
    expect(normalizeCrmPage(-3)).toBe(1);
    expect(normalizeCrmPage(Number.NaN)).toBe(1);
    expect(normalizeCrmPageSize(40)).toBe(25);
    expect(normalizeCrmPageSize(50)).toBe(50);
  });

  it("keeps an empty result on one page and calculates exact page counts", () => {
    expect(getCrmPageCount(0, 25)).toBe(1);
    expect(getCrmPageCount(25, 25)).toBe(1);
    expect(getCrmPageCount(26, 25)).toBe(2);
    expect(getCrmPageCount(101, 50)).toBe(3);
  });

  it("clamps a page after the final record is removed", () => {
    expect(clampCrmPage(4, 51, 25)).toBe(3);
    expect(clampCrmPage(4, 0, 25)).toBe(1);
  });
});
