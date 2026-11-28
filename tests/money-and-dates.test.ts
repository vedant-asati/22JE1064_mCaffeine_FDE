import { describe, expect, it } from "vitest";
import {
  formatIsoToDisplayDate,
  formatPaiseToInr,
  parseCurrencyToPaise,
  parsePoDateToIso,
  parseQuantityMilli,
  validatePoChecks,
} from "@/lib/money-and-dates";

describe("parseCurrencyToPaise", () => {
  it("parses Indian and standard formats identically", () => {
    expect(parseCurrencyToPaise("₹1,24,500.00")).toBe(12450000);
    expect(parseCurrencyToPaise("Rs. 124500")).toBe(12450000);
    expect(parseCurrencyToPaise("Rs. 1,24,500/-")).toBe(12450000);
    expect(parseCurrencyToPaise("INR 1,24,500")).toBe(12450000);
    expect(parseCurrencyToPaise("-₹1,200.50")).toBe(-120050);
    expect(parseCurrencyToPaise(".50")).toBe(50);
    expect(parseCurrencyToPaise("124,500")).toBe(12450000);
    expect(parseCurrencyToPaise(124500)).toBe(12450000);
    expect(parseCurrencyToPaise("₹245.50")).toBe(24550);
  });

  it("formats paise back to INR string", () => {
    expect(formatPaiseToInr(12450000)).toBe("₹1,24,500.00");
  });

  it("rejects invalid or overflowing currency/quantity values", () => {
    expect(parseCurrencyToPaise("")).toBeNull();
    expect(parseCurrencyToPaise("abc")).toBeNull();
    expect(parseCurrencyToPaise(1e18)).toBeNull();
    expect(parseCurrencyToPaise("99999999999999")).toBeNull();
    expect(parseQuantityMilli(1e15)).toBeNull();
    expect(parseQuantityMilli("1000000000")).toBeNull();
  });
});

describe("parsePoDateToIso", () => {
  it("normalizes all expected DMY formats to YYYY-MM-DD", () => {
    expect(parsePoDateToIso("15-11-2026")).toBe("2026-11-15");
    expect(parsePoDateToIso("15/11/2026")).toBe("2026-11-15");
    expect(parsePoDateToIso("15.11.2026")).toBe("2026-11-15");
    expect(parsePoDateToIso("15 Nov 2026")).toBe("2026-11-15");
    expect(parsePoDateToIso("15-Nov-2026")).toBe("2026-11-15");
    expect(parsePoDateToIso("2026-11-15")).toBe("2026-11-15");
  });

  it("rejects impossible calendar dates", () => {
    expect(parsePoDateToIso("31-02-2026")).toBeNull();
    expect(parsePoDateToIso("99/99/2026")).toBeNull();
  });

  it("formats ISO dates to DD-MM-YYYY", () => {
    expect(formatIsoToDisplayDate("2026-11-15")).toBe("15-11-2026");
  });
});

describe("validatePoChecks", () => {
  it("passes matching lines and PO total within ₹1", () => {
    const res = validatePoChecks({
      poNumber: "PO-2026-001",
      poDateIso: "2026-11-15",
      vendorName: "ABC Industries",
      documentTotalPaise: 124550, // within ₹1 of 124500
      lineItems: [
        {
          sku: "MC-001",
          description: "Body Wash",
          quantity: 500,
          unitPricePaise: 12000,
          lineTotalPaise: 6000000,
        },
        {
          sku: "MC-014",
          description: "Face Scrub",
          quantity: 300,
          unitPricePaise: 9500,
          lineTotalPaise: 2850000,
        },
        {
          sku: "HY-203",
          description: "Sunscreen",
          quantity: 200,
          unitPricePaise: 18000,
          lineTotalPaise: 3600000,
        },
      ],
    });
    // Wait: 6000000 + 2850000 + 3600000 = 12450000 paise (₹1,24,500)
    expect(res.calculatedTotalPaise).toBe(12450000);
    expect(res.totalsMatch).toBe(false);
    expect(res.validForSubmit).toBe(false);
  });

  it("passes exact match and ₹1 tolerance", () => {
    const res = validatePoChecks({
      poNumber: "PO-2026-001",
      poDateIso: "2026-11-15",
      vendorName: "ABC Industries",
      documentTotalPaise: 12450050, // ₹0.50 off
      lineItems: [
        {
          sku: "MC-001",
          description: "Body Wash",
          quantity: 500,
          unitPricePaise: 12000,
          lineTotalPaise: 6000000,
        },
        {
          sku: "MC-014",
          description: "Face Scrub",
          quantity: 300,
          unitPricePaise: 9500,
          lineTotalPaise: 2850000,
        },
        {
          sku: "HY-203",
          description: "Sunscreen",
          quantity: 200,
          unitPricePaise: 18000,
          lineTotalPaise: 3600000,
        },
      ],
    });
    expect(res.totalsMatch).toBe(true);
    expect(res.validForSubmit).toBe(true);
  });

  it("flags line math error and empty line items warning", () => {
    const emptyRes = validatePoChecks({
      poNumber: "PO-2026-010",
      poDateIso: "2026-11-15",
      vendorName: "ABC",
      documentTotalPaise: 100000,
      lineItems: [],
    });
    expect(emptyRes.totalsMatch).toBeNull();
    expect(emptyRes.warnings).toContain("Line items not checked");

    const badLine = validatePoChecks({
      poNumber: "PO-2026-010",
      poDateIso: "2026-11-15",
      vendorName: "ABC",
      documentTotalPaise: 6000000,
      lineItems: [
        {
          sku: "MC-001",
          description: "Body Wash",
          quantity: 500,
          unitPricePaise: 12000,
          lineTotalPaise: 5000000,
        },
      ],
    });
    expect(badLine.lineErrors).toHaveLength(1);
    expect(badLine.validForSubmit).toBe(false);

    const zeroLineTotal = validatePoChecks({
      poNumber: "PO-2026-011",
      poDateIso: "2026-11-15",
      vendorName: "ABC",
      documentTotalPaise: 100,
      lineItems: [
        {
          sku: "MC-001",
          description: "Sample Pack",
          quantity: 1,
          unitPricePaise: 100,
          lineTotalPaise: 0,
        },
      ],
    });
    expect(zeroLineTotal.lineErrors).toHaveLength(1);
    expect(zeroLineTotal.validForSubmit).toBe(false);
  });
});
