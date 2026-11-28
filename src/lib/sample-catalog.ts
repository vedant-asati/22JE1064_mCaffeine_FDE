export interface PreloadedSamplePdf {
  id: string;
  label: string;
  badge: string;
  badgeTone: "emerald" | "rose" | "amber" | "indigo" | "slate";
  hint: string;
  filename: string;
  url: string;
}

export const NEW_PO_SAMPLES: PreloadedSamplePdf[] = [
  {
    id: "s1",
    label: "Digital Valid (Official #1)",
    badge: "Valid · PO-2026-001",
    badgeTone: "emerald",
    hint: "5 items, wrapped description, exact ₹2,54,200 match",
    filename: "01_digital_valid_PO-2026-001.pdf",
    url: "/sample-pdfs/01_digital_valid_PO-2026-001.pdf",
  },
  {
    id: "s2",
    label: "Math Mismatch (Official #2)",
    badge: "Mismatch · PO-2026-003",
    badgeTone: "rose",
    hint: "Printed ₹1,42,500 vs lines ₹1,24,500 (Draft allowed, submit blocked)",
    filename: "02_math_mismatch_PO-2026-003.pdf",
    url: "/sample-pdfs/02_math_mismatch_PO-2026-003.pdf",
  },
  {
    id: "s3",
    label: "Duplicate PO# Resent (Official #3)",
    badge: "Duplicate · PO-2026-001",
    badgeTone: "amber",
    hint: "Different PDF bytes, same PO-2026-001 (upload #1 first to trigger 409)",
    filename: "03_duplicate_po_PO-2026-001.pdf",
    url: "/sample-pdfs/03_duplicate_po_PO-2026-001.pdf",
  },
  {
    id: "s4",
    label: "Garbled Text Scan (Official #4)",
    badge: "OCR / AI · PO-2026-005",
    badgeTone: "indigo",
    hint: "Unreadable text layer — tests manual / Gemini AI OCR fallback",
    filename: "04_garbled_ocr_PO-2026-005.pdf",
    url: "/sample-pdfs/04_garbled_ocr_PO-2026-005.pdf",
  },
  {
    id: "s9",
    label: "Clean Image Scan",
    badge: "Local OCR · PO-2026-009",
    badgeTone: "indigo",
    hint: "Rasterized scan — tests Run Local OCR (In-browser) & AI OCR",
    filename: "05_clean_scan_PO-2026-009.pdf",
    url: "/sample-pdfs/05_clean_scan_PO-2026-009.pdf",
  },
  {
    id: "s13",
    label: "Tilted Faint Scan",
    badge: "Skewed OCR · PO-2026-013",
    badgeTone: "indigo",
    hint: "Skewed low-contrast scan — tests Local OCR & AI OCR",
    filename: "06_tilted_scan_PO-2026-013.pdf",
    url: "/sample-pdfs/06_tilted_scan_PO-2026-013.pdf",
  },
  {
    id: "s7",
    label: "Boxed Table + Sr. Col",
    badge: "Digital · PO-2026-007",
    badgeTone: "slate",
    hint: "Bordered cells with Sr. column (₹1,91,400)",
    filename: "07_boxed_digital_PO-2026-007.pdf",
    url: "/sample-pdfs/07_boxed_digital_PO-2026-007.pdf",
  },
  {
    id: "s14",
    label: "Sandbox Digital #14",
    badge: "Extra · PO-2026-014",
    badgeTone: "emerald",
    hint: "Extra unique valid PO (₹58,000) for repeat testing",
    filename: "08_sandbox_valid_PO-2026-014.pdf",
    url: "/sample-pdfs/08_sandbox_valid_PO-2026-014.pdf",
  },
  {
    id: "s15",
    label: "Sandbox Digital #15",
    badge: "Extra · PO-2026-015",
    badgeTone: "emerald",
    hint: "Extra unique valid PO (₹55,000) for repeat testing",
    filename: "09_sandbox_valid_PO-2026-015.pdf",
    url: "/sample-pdfs/09_sandbox_valid_PO-2026-015.pdf",
  },
  {
    id: "s16",
    label: "Sandbox Mismatch #16",
    badge: "Extra · PO-2026-016",
    badgeTone: "rose",
    hint: "Extra unique math mismatch PO (₹39,500 vs ₹35,000)",
    filename: "10_sandbox_mismatch_PO-2026-016.pdf",
    url: "/sample-pdfs/10_sandbox_mismatch_PO-2026-016.pdf",
  },
];

export const REPLACEMENT_SAMPLES: PreloadedSamplePdf[] = [
  {
    id: "fix-103",
    label: "Corrected PO-2026-103 (₹19.50 rate)",
    badge: "Fixes Rejected #103",
    badgeTone: "emerald",
    hint: "Updates MC-305 unit price to approved ₹19.50 rate (₹29,250)",
    filename: "corrected_PO-2026-103.pdf",
    url: "/sample-pdfs/corrected_PO-2026-103.pdf",
  },
  {
    id: "fix-003",
    label: "Corrected PO-2026-003 (₹1,24,500)",
    badge: "Fixes Sample #2",
    badgeTone: "emerald",
    hint: "Fixes PO total mismatch on PO-2026-003",
    filename: "corrected_PO-2026-003.pdf",
    url: "/sample-pdfs/corrected_PO-2026-003.pdf",
  },
];

export const BADGE_TONE_CLASSES: Record<PreloadedSamplePdf["badgeTone"], string> = {
  emerald: "bg-emerald-50 text-emerald-800 border-emerald-200",
  rose: "bg-rose-50 text-rose-800 border-rose-200",
  amber: "bg-amber-50 text-amber-800 border-amber-200",
  indigo: "bg-indigo-50 text-indigo-800 border-indigo-200",
  slate: "bg-slate-100 text-slate-700 border-slate-200",
};

export async function fetchSampleAsFile(sample: PreloadedSamplePdf): Promise<File> {
  const res = await fetch(sample.url);
  if (!res.ok) {
    throw new Error(`Could not load sample PDF (${sample.filename}).`);
  }
  const blob = await res.blob();
  return new File([blob], sample.filename, { type: "application/pdf" });
}
