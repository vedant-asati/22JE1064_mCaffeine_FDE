import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { parsePurchaseOrderPdf } from "@/lib/pdf-parser";

const SAMPLES_DIR = path.resolve(process.cwd(), "tmp/FDE_Assignment");

function readSample(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(SAMPLES_DIR, name)));
}

describe("parsePurchaseOrderPdf on assignment fixtures", () => {
  it("extracts sample_1_digital.pdf including multi-line description", async () => {
    const res = await parsePurchaseOrderPdf(readSample("sample_1_digital.pdf"));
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
    const res = await parsePurchaseOrderPdf(readSample("sample_2_mismatch.pdf"));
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
    const res = await parsePurchaseOrderPdf(readSample("sample_3_resent.pdf"));
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-001");
    expect(res.poDateIso).toBe("2026-11-15");
    expect(res.vendorName).toBe("ABC Industries");
    expect(res.lineItems).toHaveLength(5);
    expect(res.checks.totalsMatch).toBe(true);
  });

  it("detects sample_4_garbled.pdf as unreadable without filling garbage", async () => {
    const res = await parsePurchaseOrderPdf(readSample("sample_4_garbled.pdf"));
    expect(res.readable).toBe(false);
    expect(res.extractionMethod).toBe("manual");
    expect(res.poNumber).toBe("");
    expect(res.vendorName).toBe("");
    expect(res.lineItems).toHaveLength(0);
    expect(res.unreadableReason).toMatch(/garbled|scanned/i);
  });
});
