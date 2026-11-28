import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { parsePurchaseOrderPdf } from "@/lib/pdf-parser";

const ASSIGN_DIR = path.resolve(process.cwd(), "tmp/FDE_Assignment");
const SAMPLES_DIR = path.resolve(process.cwd(), "samples");

function readPdf(dir: string, name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(dir, name)));
}

describe("parsePurchaseOrderPdf on assignment fixtures", () => {
  it("extracts sample_1_digital.pdf including multi-line description", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(ASSIGN_DIR, "sample_1_digital.pdf"));
    expect(res.readable).toBe(true);
    expect(res.extractionMethod).toBe("text_layer");
    expect(res.poNumber).toBe("PO-2026-001");
    expect(res.poDateIso).toBe("2026-11-15");
    expect(res.vendorName).toBe("ABC Industries");
    expect(res.documentTotalPaise).toBe(25420000);
    expect(res.lineItems).toHaveLength(5);
    expect(res.lineItems[3].sku).toBe("MC-027");
    expect(res.lineItems[3].description).toBe(
      "Coffee Body Scrub with Arabica Extract and Walnut Shell 250g"
    );
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("extracts sample_2_mismatch.pdf and flags PO total mismatch", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(ASSIGN_DIR, "sample_2_mismatch.pdf"));
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-003");
    expect(res.poDateIso).toBe("2026-11-20");
    expect(res.vendorName).toBe("XYZ Cosmetics LLP");
    expect(res.lineItems).toHaveLength(3);
    expect(res.checks.calculatedTotalPaise).toBe(12450000);
    expect(res.documentTotalPaise).toBe(14250000);
    expect(res.checks.totalsMatch).toBe(false);
    expect(res.checks.validForSubmit).toBe(false);
  });

  it("extracts sample_3_resent.pdf with Nov date and same PO number", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(ASSIGN_DIR, "sample_3_resent.pdf"));
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-001");
    expect(res.poDateIso).toBe("2026-11-15");
    expect(res.vendorName).toBe("ABC Industries");
    expect(res.lineItems).toHaveLength(5);
    expect(res.checks.totalsMatch).toBe(true);
  });

  it("detects sample_4_garbled.pdf as unreadable without filling garbage", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(ASSIGN_DIR, "sample_4_garbled.pdf"));
    expect(res.readable).toBe(false);
    expect(res.extractionMethod).toBe("manual");
    expect(res.poNumber).toBe("");
    expect(res.vendorName).toBe("");
    expect(res.lineItems).toHaveLength(0);
    expect(res.unreadableReason).toMatch(/garbled|scanned/i);
  });
});

describe("parsePurchaseOrderPdf on extended synthetic fixtures", () => {
  it("flags line-level math mismatch in sample_5_line_mismatch.pdf", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(SAMPLES_DIR, "sample_5_line_mismatch.pdf"));
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-005L");
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.lineErrors).toHaveLength(1);
    expect(res.checks.validForSubmit).toBe(false);
  });

  it("handles Order No., DD/MM/YYYY, Rs., wrapped desc, and ₹1 tolerance in sample_6_messy_formats.pdf", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(SAMPLES_DIR, "sample_6_messy_formats.pdf"));
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-006");
    expect(res.poDateIso).toBe("2026-11-15");
    expect(res.vendorName).toBe("Veda Botanicals Pvt Ltd");
    expect(res.lineItems).toHaveLength(2);
    expect(res.lineItems[0].description).toBe(
      "Cold-Pressed Arabica Coffee Oil Grade A Cosmetic Bulk Pack 5L"
    );
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("extracts boxed digital template sample_7_boxed_digital.pdf cleanly", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(SAMPLES_DIR, "sample_7_boxed_digital.pdf"));
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-007");
    expect(res.poDateIso).toBe("2026-11-22");
    expect(res.vendorName).toBe("Green Leaf Naturals");
    expect(res.documentTotalPaise).toBe(19140000);
    expect(res.lineItems).toHaveLength(4);
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("extracts multi-page line items in sample_8_multipage.pdf", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(SAMPLES_DIR, "sample_8_multipage.pdf"));
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-008");
    expect(res.poDateIso).toBe("2026-11-24");
    expect(res.lineItems).toHaveLength(4);
    expect(res.documentTotalPaise).toBe(2320000);
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("detects image-only scan sample_9_scanned_image.pdf as unreadable", async () => {
    const res = await parsePurchaseOrderPdf(readPdf(SAMPLES_DIR, "sample_9_scanned_image.pdf"));
    expect(res.readable).toBe(false);
    expect(res.extractionMethod).toBe("manual");
    expect(res.unreadableReason).toMatch(/scanned/i);
  });
});
