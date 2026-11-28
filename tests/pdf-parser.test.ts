import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { parsePurchaseOrderPdf } from "@/lib/pdf-parser";

const ASSIGN_DIR = path.resolve(process.cwd(), "tmp/FDE_Assignment");
const SAMPLES_DIR = path.resolve(process.cwd(), "samples");

function readPdf(dir: string, ...segments: string[]): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(dir, ...segments)));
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

describe("parsePurchaseOrderPdf on grouped synthetic fixtures", () => {
  it("handles Order No., DD/MM/YYYY, Rs., wrapped desc, and ₹1 tolerance (sample_6)", async () => {
    const res = await parsePurchaseOrderPdf(
      readPdf(SAMPLES_DIR, "01_valid_digital", "sample_6_messy_formats.pdf")
    );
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
    const res = await parsePurchaseOrderPdf(
      readPdf(SAMPLES_DIR, "01_valid_digital", "sample_7_boxed_digital.pdf")
    );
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
    const res = await parsePurchaseOrderPdf(
      readPdf(SAMPLES_DIR, "01_valid_digital", "sample_8_multipage.pdf")
    );
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-008");
    expect(res.poDateIso).toBe("2026-11-24");
    expect(res.lineItems).toHaveLength(4);
    expect(res.documentTotalPaise).toBe(2320000);
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("handles decimal quantities, P.O. #, and dot date in sample_10_decimal_qty.pdf", async () => {
    const res = await parsePurchaseOrderPdf(
      readPdf(SAMPLES_DIR, "01_valid_digital", "sample_10_decimal_qty.pdf")
    );
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-010");
    expect(res.poDateIso).toBe("2026-11-19");
    expect(res.lineItems).toHaveLength(2);
    expect(res.lineItems[0].quantity).toBe(12.5);
    expect(res.lineItems[1].quantity).toBe(7.25);
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("extracts 8-line multi-page PO in sample_11_large_po.pdf", async () => {
    const res = await parsePurchaseOrderPdf(
      readPdf(SAMPLES_DIR, "01_valid_digital", "sample_11_large_po.pdf")
    );
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-011");
    expect(res.lineItems).toHaveLength(8);
    expect(res.documentTotalPaise).toBe(17255000);
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("flags line-level math mismatch in sample_5_line_mismatch.pdf", async () => {
    const res = await parsePurchaseOrderPdf(
      readPdf(SAMPLES_DIR, "02_math_errors", "sample_5_line_mismatch.pdf")
    );
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-005L");
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.lineErrors).toHaveLength(1);
    expect(res.checks.validForSubmit).toBe(false);
  });

  it("flags PO total mismatch in sample_12_po_total_mismatch.pdf", async () => {
    const res = await parsePurchaseOrderPdf(
      readPdf(SAMPLES_DIR, "02_math_errors", "sample_12_po_total_mismatch.pdf")
    );
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-012");
    expect(res.checks.calculatedTotalPaise).toBe(2050000);
    expect(res.documentTotalPaise).toBe(2300000);
    expect(res.checks.totalsMatch).toBe(false);
    expect(res.checks.validForSubmit).toBe(false);
  });

  it("detects image-only scans sample_9 and sample_13 as unreadable", async () => {
    for (const file of ["sample_9_scanned_image.pdf", "sample_13_tilted_faint_scan.pdf"]) {
      const res = await parsePurchaseOrderPdf(
        readPdf(SAMPLES_DIR, "03_unreadable_scans", file)
      );
      expect(res.readable).toBe(false);
      expect(res.extractionMethod).toBe("manual");
      expect(res.unreadableReason).toMatch(/scanned/i);
    }
  });

  it("handles corrupt %PDF- bytes gracefully without throwing", async () => {
    const corrupt = new TextEncoder().encode("%PDF-1.4\nnot-valid-objects-at-all");
    const res = await parsePurchaseOrderPdf(corrupt);
    expect(res.readable).toBe(false);
    expect(res.extractionMethod).toBe("manual");
    expect(res.unreadableReason).toMatch(/corrupt|malformed|manually/i);
  });

  it("extracts valid replacement PDFs under samples/05_corrected_replacements cleanly", async () => {
    const expected: Array<[string, string, number]> = [
      ["demo_103_corrected.pdf", "PO-2026-103", 2925000],
      ["sample_2_corrected.pdf", "PO-2026-003", 12450000],
      ["sample_5_corrected.pdf", "PO-2026-005L", 500000],
      ["sample_12_corrected.pdf", "PO-2026-012", 2050000],
    ];
    for (const [file, poNumber, totalPaise] of expected) {
      const res = await parsePurchaseOrderPdf(
        readPdf(SAMPLES_DIR, "05_corrected_replacements", file)
      );
      expect(res.readable).toBe(true);
      expect(res.poNumber).toBe(poNumber);
      expect(res.documentTotalPaise).toBe(totalPaise);
      expect(res.checks.totalsMatch).toBe(true);
      expect(res.checks.validForSubmit).toBe(true);
    }
  });
});
