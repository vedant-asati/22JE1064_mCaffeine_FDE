import { describe, expect, it, vi } from "vitest";
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/auth";
import { normalizeGeminiOcrPayload } from "@/lib/gemini-ocr";
import { parsePositionedTextItems } from "@/lib/pdf-parser";
import { normalizeLineItems } from "@/lib/po-service";
import { isOwnedStoragePath, isValidPdfMagicHeader } from "@/lib/storage";

describe("auth helpers", () => {
  it("hashes and verifies passwords with bcrypt", async () => {
    const hash = await hashPassword("SecretPass#1");
    expect(hash.startsWith("$2")).toBe(true);
    expect(await verifyPassword("SecretPass#1", hash)).toBe(true);
    expect(await verifyPassword("WrongPass", hash)).toBe(false);
  });

  it("signs and verifies JWT session tokens", async () => {
    process.env.AUTH_JWT_SECRET = "test-secret-key-for-unit-tests-only-123456";
    const token = await signSessionToken({
      id: "11111111-1111-1111-1111-111111111111",
      username: "lead1",
      email: "lead1@pepbrands.in",
      displayName: "Lead One",
      roles: ["CREATOR", "APPROVER"],
    });
    const decoded = await verifySessionToken(token);
    expect(decoded).not.toBeNull();
    expect(decoded?.username).toBe("lead1");
    expect(decoded?.roles).toEqual(["CREATOR", "APPROVER"]);
    expect(await verifySessionToken(token + "tampered")).toBeNull();
  });
});

describe("storage and line normalization guards", () => {
  it("validates %PDF- magic bytes and strict user-owned storage paths", () => {
    expect(isValidPdfMagicHeader(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe(true);
    expect(isValidPdfMagicHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBe(false);

    const uid = "11111111-1111-1111-1111-111111111111";
    const fid = "22222222-2222-2222-2222-222222222222";
    expect(isOwnedStoragePath(`pos/${uid}/${fid}.pdf`, uid)).toBe(true);
    expect(isOwnedStoragePath(`pos/${uid}/../other/${fid}.pdf`, uid)).toBe(false);
    expect(isOwnedStoragePath(`pos/${uid}/arbitrary.txt`, uid)).toBe(false);
  });

  it("rejects non-positive quantities or unit prices in normalizeLineItems", () => {
    const badQty = normalizeLineItems([
      { sku: "MC-001", description: "Body Wash", quantity: 0, unitPrice: "100", lineTotal: "0" },
    ]);
    expect(badQty.ok).toBe(false);

    const badPrice = normalizeLineItems([
      { sku: "MC-001", description: "Body Wash", quantity: 10, unitPrice: "-5", lineTotal: "0" },
    ]);
    expect(badPrice.ok).toBe(false);

    const good = normalizeLineItems([
      {
        sku: "MC-001",
        description: "Body Wash",
        quantity: "500",
        unitPrice: "₹120.00",
        lineTotal: "₹60,000.00",
      },
    ]);
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.data[0].unitPricePaise).toBe(12000);
      expect(good.data[0].lineTotalPaise).toBe(6000000);
    }
  });
});

describe("Tier-2 OCR box parser & Tier-3 Gemini normalization", () => {
  it("parses simulated Tesseract OCR bounding boxes into a valid PO", () => {
    const ocrPage = [
      { str: "PO Number : PO-2026-099", x: 50, y: 700, width: 140, height: 12 },
      { str: "PO Date : 18-11-2026", x: 420, y: 700, width: 120, height: 12 },
      { str: "Vendor : Lotus Packaging", x: 50, y: 680, width: 140, height: 12 },
      { str: "SKU", x: 50, y: 620, width: 25, height: 10 },
      { str: "Description", x: 112, y: 620, width: 65, height: 10 },
      { str: "Qty", x: 352, y: 620, width: 25, height: 10 },
      { str: "Unit Price", x: 404, y: 620, width: 50, height: 10 },
      { str: "Amount", x: 509, y: 620, width: 40, height: 10 },
      { str: "PK-10", x: 50, y: 595, width: 35, height: 10 },
      { str: "Pump Dispenser", x: 112, y: 595, width: 90, height: 10 },
      { str: "100", x: 353, y: 595, width: 22, height: 10 },
      { str: "Rs. 50.00", x: 410, y: 595, width: 45, height: 10 },
      { str: "Rs. 5,000.00", x: 498, y: 595, width: 60, height: 10 },
      { str: "PO TOTAL :", x: 310, y: 550, width: 65, height: 12 },
      { str: "Rs. 5,000.00", x: 495, y: 550, width: 65, height: 12 },
    ];

    const res = parsePositionedTextItems([ocrPage], "ocr_tesseract");
    expect(res.readable).toBe(true);
    expect(res.extractionMethod).toBe("ocr_tesseract");
    expect(res.poNumber).toBe("PO-2026-099");
    expect(res.poDateIso).toBe("2026-11-18");
    expect(res.vendorName).toBe("Lotus Packaging");
    expect(res.lineItems).toHaveLength(1);
    expect(res.checks.totalsMatch).toBe(true);
  });

  it("parses split word-level OCR headers ('Unit'+'Price', 'Line'+'Total') and below-row PO Total", () => {
    const wordBoxPage = [
      { str: "PO Number:", x: 40, y: 720, width: 65, height: 12 },
      { str: "PO-2026-088", x: 112, y: 720, width: 70, height: 12 },
      { str: "Date:", x: 40, y: 700, width: 30, height: 12 },
      { str: "15-Nov-2026", x: 80, y: 700, width: 65, height: 12 },
      { str: "Vendor:", x: 40, y: 680, width: 45, height: 12 },
      { str: "mCaffeine Partner", x: 92, y: 680, width: 100, height: 12 },
      { str: "SKU", x: 40, y: 630, width: 24, height: 10 },
      { str: "Description", x: 110, y: 630, width: 60, height: 10 },
      { str: "Qty", x: 320, y: 630, width: 20, height: 10 },
      { str: "Unit", x: 380, y: 630, width: 20, height: 10 },
      { str: "Price", x: 406, y: 630, width: 26, height: 10 },
      { str: "Line", x: 490, y: 630, width: 20, height: 10 },
      { str: "Total", x: 516, y: 630, width: 26, height: 10 },
      { str: "MC-55", x: 40, y: 600, width: 35, height: 10 },
      { str: "Caffeine Scrub", x: 110, y: 600, width: 85, height: 10 },
      { str: "10", x: 322, y: 600, width: 14, height: 10 },
      { str: "100.00", x: 386, y: 600, width: 36, height: 10 },
      { str: "1,000.00", x: 492, y: 600, width: 45, height: 10 },
      { str: "PO Total", x: 380, y: 560, width: 45, height: 12 },
      { str: "₹1,000.00", x: 382, y: 542, width: 55, height: 12 },
    ];

    const res = parsePositionedTextItems([wordBoxPage], "ocr_tesseract");
    expect(res.readable).toBe(true);
    expect(res.poDateIso).toBe("2026-11-15");
    expect(res.lineItems).toHaveLength(1);
    expect(res.documentTotalPaise).toBe(100000);
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("extracts tilted OCR scans with squashed UnitPrice header and near-Qty units like '5kg'", () => {
    const tiltedBoxes = [
      { str: "Order", x: 34.0, y: 670.8, width: 29.6, height: 10 },
      { str: "No.", x: 67.6, y: 672.0, width: 16.8, height: 10 },
      { str: ":", x: 88.4, y: 672.8, width: 2.4, height: 10 },
      { str: "PO-2026-013", x: 95.6, y: 672.8, width: 70.0, height: 10 },
      { str: "PO", x: 375.6, y: 681.6, width: 14.4, height: 10 },
      { str: "Date", x: 394.8, y: 682.4, width: 22.4, height: 10 },
      { str: ":", x: 421.6, y: 682.8, width: 2.0, height: 10 },
      { str: "26/11/2026", x: 428.0, y: 683.2, width: 54.4, height: 10 },
      { str: "Vendor", x: 34.8, y: 648.0, width: 32.4, height: 10 },
      { str: ":", x: 70.8, y: 648.8, width: 1.6, height: 10 },
      { str: "Malabar", x: 76.8, y: 649.2, width: 36.0, height: 10 },
      { str: "Spices", x: 115.6, y: 648.8, width: 29.6, height: 10 },
      { str: "&", x: 149.2, y: 651.6, width: 6.0, height: 10 },
      { str: "Oils", x: 158.8, y: 651.6, width: 17.2, height: 10 },
      { str: "SKU", x: 36.0, y: 608.4, width: 22.4, height: 10 },
      { str: "Description", x: 75.2, y: 608.4, width: 60.0, height: 10 },
      { str: "Qty", x: 203.2, y: 611.6, width: 18.0, height: 10 },
      { str: "UnitPrice", x: 237.2, y: 614.8, width: 50.8, height: 10 },
      { str: "Amount", x: 303.6, y: 617.2, width: 42.0, height: 10 },
      { str: "MC-701", x: 37.2, y: 583.2, width: 37.2, height: 10 },
      { str: "Cardamom", x: 81.2, y: 584.4, width: 48.4, height: 10 },
      { str: "Essential", x: 134.0, y: 586.4, width: 40.4, height: 10 },
      { str: "Oil", x: 178.0, y: 588.0, width: 12.4, height: 10 },
      { str: "5kg", x: 194.4, y: 586.4, width: 14.8, height: 10 },
      { str: "10", x: 230.0, y: 589.2, width: 10.0, height: 10 },
      { str: "Rs.", x: 258.0, y: 590.4, width: 14.0, height: 10 },
      { str: "3,200.00", x: 276.4, y: 588.8, width: 39.2, height: 10 },
      { str: "Rs.", x: 324.8, y: 592.0, width: 13.6, height: 10 },
      { str: "32,000.00", x: 343.2, y: 591.2, width: 44.4, height: 10 },
      { str: "PO", x: 360.0, y: 548.8, width: 15.2, height: 10 },
      { str: "TOTAL", x: 378.4, y: 550.0, width: 43.2, height: 10 },
      { str: ":", x: 418.4, y: 547.2, width: 4.0, height: 10 },
      { str: "Rs.", x: 431.6, y: 551.2, width: 16.4, height: 10 },
      { str: "32,000.00", x: 452.4, y: 550.4, width: 48.0, height: 10 },
    ];

    const res = parsePositionedTextItems([tiltedBoxes], "ocr_tesseract");
    expect(res.readable).toBe(true);
    expect(res.poNumber).toBe("PO-2026-013");
    expect(res.poDateIso).toBe("2026-11-26");
    expect(res.vendorName).toBe("Malabar Spices & Oils");
    expect(res.lineItems).toHaveLength(1);
    expect(res.lineItems[0]).toEqual({
      sku: "MC-701",
      description: "Cardamom Essential Oil 5kg",
      quantity: 10,
      unitPricePaise: 320000,
      lineTotalPaise: 3200000,
    });
    expect(res.documentTotalPaise).toBe(3200000);
    expect(res.checks.totalsMatch).toBe(true);
    expect(res.checks.validForSubmit).toBe(true);
  });

  it("normalizes Gemini JSON output and preserves mismatched printed totals", () => {
    const res = normalizeGeminiOcrPayload({
      po_number: "PO-2026-005",
      po_date: "22/11/2026",
      vendor_name: "Green Leaf Naturals",
      document_total: "Rs. 1,99,999.00", // mismatched on purpose
      line_items: [
        {
          sku: "HY-305",
          description: "Niacinamide Face Toner 150ml",
          quantity: "600",
          unit_price: "88.00",
          line_total: "52,800.00",
        },
      ],
    });

    expect(res.poNumber).toBe("PO-2026-005");
    expect(res.poDateIso).toBe("2026-11-22");
    expect(res.documentTotalPaise).toBe(19999900);
    expect(res.checks.calculatedTotalPaise).toBe(5280000);
    expect(res.checks.totalsMatch).toBe(false);
    expect(res.checks.validForSubmit).toBe(false);
  });
});

describe("/api/health unreachable database check", () => {
  it("returns 503 when database is unreachable", async () => {
    vi.resetModules();
    vi.doMock("@/db", () => ({
      checkDbHealth: async () => ({
        ok: false,
        latencyMs: 5,
        error: "Connection refused",
      }),
    }));

    const { GET } = await import("@/app/api/health/route");
    const response = await GET(new Request("http://localhost/api/health"));
    expect(response.status).toBe(503);
    const body = (await response.json()) as { status: string; db: string };
    expect(body.status).toBe("error");
    expect(body.db).toBe("unreachable");

    vi.doUnmock("@/db");
  });
});
