/**
 * Generates additional realistic PO sample PDFs in samples/ for testing edge cases:
 * - sample_5_line_mismatch.pdf  (line qty * price != line amount)
 * - sample_6_messy_formats.pdf  (Order No., DD/MM/YYYY, Rs., wrapped desc, within ₹1 tolerance)
 * - sample_7_boxed_digital.pdf  (boxed template: Purchase Order No., Order Date, SUPPLIER, Sr., Rate, Grand Total)
 * - sample_8_multipage.pdf      (line items spanning 2 pages)
 * - demo_101_approved.pdf       (clean PO-2026-101 for demo seed)
 * - demo_102_submitted.pdf      (clean PO-2026-102 for demo seed)
 * - demo_103_rejected.pdf       (clean PO-2026-103 for demo seed)
 */
import fs from "node:fs";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const OUT_DIR = path.resolve(process.cwd(), "samples");

async function createStandardPoPdf(opts: {
  filename: string;
  poLabel: string;
  poNumber: string;
  dateLabel: string;
  poDate: string;
  vendorLabel: string;
  vendorName: string;
  vendorAddr: string[];
  rows: Array<{
    sku: string;
    descLines: string[];
    qty: string;
    price: string;
    amount: string;
  }>;
  totalLabel: string;
  totalValue: string;
  pageBreakAfterRow?: number;
}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page = doc.addPage([595, 842]);
  const draw = (
    p: typeof page,
    text: string,
    x: number,
    y: number,
    size = 10,
    isBold = false
  ) => {
    p.drawText(text, {
      x,
      y,
      size,
      font: isBold ? bold : font,
      color: rgb(0.1, 0.1, 0.12),
    });
  };

  draw(page, "PEP BRANDS PVT. LTD.", 210, 778, 14, true);
  draw(
    page,
    "4th Floor, Andheri East, Mumbai 400069 | GSTIN 27AAKCP1234F1Z5",
    168,
    763,
    8
  );
  draw(page, "PURCHASE ORDER", 241, 737, 12, true);

  draw(page, `${opts.poLabel} : ${opts.poNumber}`, 50, 705, 10, true);
  draw(page, `${opts.dateLabel} : ${opts.poDate}`, 425, 705, 10, true);
  draw(page, opts.vendorLabel, 50, 686, 10);
  draw(page, `: ${opts.vendorName}`, 93, 686, 10, true);
  opts.vendorAddr.forEach((line, idx) => {
    draw(page, line, 108, 671 - idx * 14, 9);
  });

  const drawTableHeader = (p: typeof page, yPos: number) => {
    draw(p, "SKU", 50, yPos, 10, true);
    draw(p, "Description", 112, yPos, 10, true);
    draw(p, "Qty", 352, yPos, 10, true);
    draw(p, "Unit Price", 404, yPos, 10, true);
    draw(p, "Amount", 509, yPos, 10, true);
    p.drawLine({
      start: { x: 50, y: yPos - 6 },
      end: { x: 550, y: yPos - 6 },
      thickness: 0.75,
      color: rgb(0.2, 0.2, 0.2),
    });
  };

  let y = 624;
  drawTableHeader(page, y);
  y -= 24;

  for (let i = 0; i < opts.rows.length; i++) {
    if (opts.pageBreakAfterRow !== undefined && i === opts.pageBreakAfterRow) {
      page = doc.addPage([595, 842]);
      y = 760;
      drawTableHeader(page, y);
      y -= 24;
    }

    const r = opts.rows[i];
    draw(page, r.sku, 50, y, 10);
    draw(page, r.descLines[0], 112, y, 10);
    draw(page, r.qty, 353, y, 10);
    draw(page, r.price, 405, y, 10);
    draw(page, r.amount, 495, y, 10);

    for (let d = 1; d < r.descLines.length; d++) {
      y -= 14;
      draw(page, r.descLines[d], 112, y, 10);
    }
    y -= 20;
  }

  y -= 10;
  draw(page, opts.totalLabel, 309, y, 11, true);
  draw(page, opts.totalValue, 479, y, 11, true);
  draw(
    page,
    "Terms: Prices are inclusive of freight. Quote PO number on all invoices.",
    50,
    y - 45,
    8
  );

  const bytes = await doc.save();
  fs.writeFileSync(path.join(OUT_DIR, opts.filename), bytes);
}

async function createBoxedDigitalPdf(filename: string) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);

  const draw = (
    text: string,
    x: number,
    y: number,
    size = 10,
    isBold = false,
    color = rgb(0.1, 0.1, 0.12)
  ) => {
    page.drawText(text, {
      x,
      y,
      size,
      font: isBold ? bold : font,
      color,
    });
  };

  // Dark banner matching sample_4 layout
  page.drawRectangle({
    x: 45,
    y: 760,
    width: 505,
    height: 44,
    color: rgb(0.14, 0.14, 0.16),
  });
  draw("PEP BRANDS", 58, 780, 15, true, rgb(1, 1, 1));
  draw("Procurement Department", 58, 767, 8, false, rgb(0.85, 0.85, 0.85));
  draw("PURCHASE ORDER", 412, 780, 13, true, rgb(1, 1, 1));

  // Boxed header grid (two rows: labels on row 1, values on row 2)
  page.drawRectangle({
    x: 45,
    y: 702,
    width: 170,
    height: 42,
    borderWidth: 0.75,
    borderColor: rgb(0.3, 0.3, 0.35),
  });
  page.drawRectangle({
    x: 215,
    y: 702,
    width: 175,
    height: 42,
    borderWidth: 0.75,
    borderColor: rgb(0.3, 0.3, 0.35),
  });
  page.drawRectangle({
    x: 390,
    y: 702,
    width: 160,
    height: 42,
    borderWidth: 0.75,
    borderColor: rgb(0.3, 0.3, 0.35),
  });

  draw("Purchase Order No.", 55, 730, 9);
  draw("Order Date", 225, 730, 9);
  draw("Currency", 400, 730, 9);

  draw("PO-2026-007", 55, 712, 11, true);
  draw("22/11/2026", 225, 712, 11, true);
  draw("INR (Rs.)", 400, 712, 11, true);

  // Supplier & Deliver To boxes
  page.drawRectangle({
    x: 45,
    y: 636,
    width: 245,
    height: 54,
    borderWidth: 0.75,
    borderColor: rgb(0.3, 0.3, 0.35),
  });
  page.drawRectangle({
    x: 305,
    y: 636,
    width: 245,
    height: 54,
    borderWidth: 0.75,
    borderColor: rgb(0.3, 0.3, 0.35),
  });

  draw("SUPPLIER", 55, 675, 9, true);
  draw("Green Leaf Naturals", 55, 660, 11, true);
  draw("14 Industrial Estate, Phase II, Baddi", 55, 646, 9);

  draw("DELIVER TO", 315, 675, 9, true);
  draw("PEP Brands - Bhiwandi Warehouse", 315, 660, 10, true);

  // Table with Sr. column + borders
  const hdrY = 600;
  page.drawRectangle({
    x: 45,
    y: hdrY - 7,
    width: 505,
    height: 22,
    color: rgb(0.95, 0.95, 0.96),
    borderWidth: 0.75,
    borderColor: rgb(0.3, 0.3, 0.35),
  });
  draw("Sr.", 50, hdrY, 10, true);
  draw("Item Code", 85, hdrY, 10, true);
  draw("Item Description", 160, hdrY, 10, true);
  draw("Qty", 365, hdrY, 10, true);
  draw("Rate (Rs.)", 420, hdrY, 10, true);
  draw("Amount (Rs.)", 480, hdrY, 10, true);

  const lines = [
    ["1", "HY-305", "Niacinamide Face Toner 150ml", "600", "88.00", "52,800.00"],
    ["2", "HY-311", "Ceramide Moisturiser 50g", "450", "132.00", "59,400.00"],
    ["3", "MC-042", "Coffee Lip Balm 4.5g", "1,200", "28.50", "34,200.00"],
    ["4", "HY-320", "Hyaluronic Sheet Mask 25ml", "1,000", "45.00", "45,000.00"],
  ];

  let y = 576;
  for (const row of lines) {
    page.drawRectangle({
      x: 45,
      y: y - 7,
      width: 505,
      height: 22,
      borderWidth: 0.5,
      borderColor: rgb(0.55, 0.55, 0.6),
    });
    draw(row[0], 50, y, 10);
    draw(row[1], 85, y, 10);
    draw(row[2], 160, y, 10);
    draw(row[3], 365, y, 10);
    draw(row[4], 425, y, 10);
    draw(row[5], 492, y, 10);
    y -= 22;
  }

  page.drawRectangle({
    x: 365,
    y: y - 24,
    width: 185,
    height: 24,
    borderWidth: 0.75,
    borderColor: rgb(0.3, 0.3, 0.35),
  });
  draw("Grand Total", 374, y - 16, 11, true);
  draw("Rs. 1,91,400.00", 460, y - 16, 11, true);

  fs.writeFileSync(path.join(OUT_DIR, filename), await doc.save());
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Sample 5: Line-item math error (100 * 50 = 5,000, printed 4,500; PO total matches line sum 4,500)
  await createStandardPoPdf({
    filename: "sample_5_line_mismatch.pdf",
    poLabel: "PO Number",
    poNumber: "PO-2026-005L",
    dateLabel: "PO Date",
    poDate: "18-11-2026",
    vendorLabel: "Vendor",
    vendorName: "Deccan Packaging Co.",
    vendorAddr: ["Plot 9, Jeedimetla", "Hyderabad 500055"],
    rows: [
      {
        sku: "PK-101",
        descLines: ["100ml Amber Glass Pump Bottle"],
        qty: "100",
        price: "Rs. 50.00",
        amount: "Rs. 4,500.00", // Wrong line math (should be 5,000.00)
      },
    ],
    totalLabel: "PO TOTAL :",
    totalValue: "Rs. 4,500.00",
  });

  // Sample 6: Messy labels ("Order No.", DD/MM/YYYY, Rs., 2-line wrap, ₹0.50 rounding within ₹1)
  await createStandardPoPdf({
    filename: "sample_6_messy_formats.pdf",
    poLabel: "Order No.",
    poNumber: "PO-2026-006",
    dateLabel: "Order Date",
    poDate: "15/11/2026",
    vendorLabel: "Supplier",
    vendorName: "Veda Botanicals Pvt Ltd",
    vendorAddr: ["Sector 18, Gurugram"],
    rows: [
      {
        sku: "MC-099",
        descLines: [
          "Cold-Pressed Arabica Coffee Oil",
          "Grade A Cosmetic Bulk Pack 5L",
        ],
        qty: "10",
        price: "Rs. 2,500.00",
        amount: "Rs. 25,000.00",
      },
      {
        sku: "HY-055",
        descLines: ["Panthenol B5 Active Powder 1kg"],
        qty: "5",
        price: "Rs. 1,400.00",
        amount: "Rs. 7,000.00",
      },
    ],
    totalLabel: "Grand Total :",
    totalValue: "Rs. 32,000.50", // ₹0.50 difference -> within ₹1 tolerance!
  });

  // Sample 7: Boxed digital template (matching sample_4's visual structure)
  await createBoxedDigitalPdf("sample_7_boxed_digital.pdf");

  // Sample 8: Multi-page PO (items across Page 1 and Page 2)
  await createStandardPoPdf({
    filename: "sample_8_multipage.pdf",
    poLabel: "PO Number",
    poNumber: "PO-2026-008",
    dateLabel: "PO Date",
    poDate: "24 Nov 2026",
    vendorLabel: "Vendor",
    vendorName: "Sahyadri Labels & Cartons",
    vendorAddr: ["MIDC Chakan, Pune"],
    rows: [
      { sku: "LB-001", descLines: ["Body Wash Front Label 200ml"], qty: "1000", price: "INR 4.50", amount: "INR 4,500.00" },
      { sku: "LB-002", descLines: ["Face Scrub Outer Carton 100g"], qty: "1000", price: "INR 8.00", amount: "INR 8,000.00" },
      { sku: "LB-003", descLines: ["Sunscreen Mono Carton 50ml"], qty: "500", price: "INR 11.00", amount: "INR 5,500.00" },
      { sku: "LB-004", descLines: ["Serum Dropper Cap 30ml"], qty: "800", price: "INR 6.50", amount: "INR 5,200.00" },
    ],
    pageBreakAfterRow: 2,
    totalLabel: "PO TOTAL :",
    totalValue: "INR 23,200.00",
  });

  // Demo seed PDFs (PO-2026-101, 102, 103) — non-conflicting with sample_1..4
  await createStandardPoPdf({
    filename: "demo_101_approved.pdf",
    poLabel: "PO Number",
    poNumber: "PO-2026-101",
    dateLabel: "PO Date",
    poDate: "10-11-2026",
    vendorLabel: "Vendor",
    vendorName: "Kaveri Aroma Extracts",
    vendorAddr: ["Peenya Industrial Area, Bengaluru"],
    rows: [
      { sku: "MC-201", descLines: ["Roasted Coffee Extract 25kg"], qty: "20", price: "Rs. 1,800.00", amount: "Rs. 36,000.00" },
      { sku: "MC-202", descLines: ["Shea Butter Refined 50kg"], qty: "10", price: "Rs. 2,400.00", amount: "Rs. 24,000.00" },
    ],
    totalLabel: "PO TOTAL :",
    totalValue: "Rs. 60,000.00",
  });

  await createStandardPoPdf({
    filename: "demo_102_submitted.pdf",
    poLabel: "PO Number",
    poNumber: "PO-2026-102",
    dateLabel: "PO Date",
    poDate: "14-11-2026",
    vendorLabel: "Vendor",
    vendorName: "Solstice Polymer Tubes",
    vendorAddr: ["Vapi GIDC, Gujarat"],
    rows: [
      { sku: "HY-401", descLines: ["100g Co-Ex Tube Printed"], qty: "2000", price: "INR 14.00", amount: "INR 28,000.00" },
      { sku: "HY-402", descLines: ["Flip-Top Matte Black Cap"], qty: "2000", price: "INR 3.50", amount: "INR 7,000.00" },
    ],
    totalLabel: "PO TOTAL :",
    totalValue: "INR 35,000.00",
  });

  await createStandardPoPdf({
    filename: "demo_103_rejected.pdf",
    poLabel: "PO Number",
    poNumber: "PO-2026-103",
    dateLabel: "PO Date",
    poDate: "16-11-2026",
    vendorLabel: "Vendor",
    vendorName: "Western Glassware Works",
    vendorAddr: ["Tarapur MIDC, Palghar"],
    rows: [
      { sku: "MC-305", descLines: ["30ml Frosted Serum Bottle"], qty: "1500", price: "Rs. 22.00", amount: "Rs. 33,000.00" },
    ],
    totalLabel: "PO TOTAL :",
    totalValue: "Rs. 33,000.00",
  });

  console.log("Generated vector sample PDFs in samples/");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
