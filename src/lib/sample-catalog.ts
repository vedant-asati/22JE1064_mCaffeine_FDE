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
    label: "PO-2026-001 · Standard Digital PO",
    badge: "Valid",
    badgeTone: "emerald",
    hint: "5 items, wrapped description, exact ₹2,54,200 match",
    filename: "01_digital_valid_PO-2026-001.pdf",
    url: "/sample-pdfs/01_digital_valid_PO-2026-001.pdf",
  },
  {
    id: "s2",
    label: "PO-2026-003 · Total Mismatch PO",
    badge: "Math Error",
    badgeTone: "rose",
    hint: "Printed ₹1,42,500 vs lines ₹1,24,500 (Draft allowed, submit blocked)",
    filename: "02_math_mismatch_PO-2026-003.pdf",
    url: "/sample-pdfs/02_math_mismatch_PO-2026-003.pdf",
  },
  {
    id: "s3",
    label: "PO-2026-001 · Re-sent Duplicate PO",
    badge: "Duplicate",
    badgeTone: "amber",
    hint: "Different file, same PO-2026-001 (save #1 first to trigger 409)",
    filename: "03_duplicate_po_PO-2026-001.pdf",
    url: "/sample-pdfs/03_duplicate_po_PO-2026-001.pdf",
  },
  {
    id: "s4",
    label: "PO-2026-005 · Garbled & Shaded Table",
    badge: "Needs AI OCR",
    badgeTone: "indigo",
    hint: "Corrupted text layer — best tested with Gemini AI OCR",
    filename: "04_garbled_ocr_PO-2026-005.pdf",
    url: "/sample-pdfs/04_garbled_ocr_PO-2026-005.pdf",
  },
  {
    id: "s9",
    label: "PO-2026-009 · Scanned PO",
    badge: "Local OCR",
    badgeTone: "indigo",
    hint: "Clean image scan — works with Local OCR or Gemini AI",
    filename: "05_clean_scan_PO-2026-009.pdf",
    url: "/sample-pdfs/05_clean_scan_PO-2026-009.pdf",
  },
  {
    id: "s13",
    label: "PO-2026-013 · Tilted Scanned PO",
    badge: "Local OCR",
    badgeTone: "indigo",
    hint: "Slightly tilted scan — works with Local OCR or Gemini AI",
    filename: "06_tilted_scan_PO-2026-013.pdf",
    url: "/sample-pdfs/06_tilted_scan_PO-2026-013.pdf",
  },
  {
    id: "s7",
    label: "PO-2026-007 · Boxed Digital PO",
    badge: "Valid",
    badgeTone: "emerald",
    hint: "Bordered table layout with Sr. column (₹1,91,400)",
    filename: "07_boxed_digital_PO-2026-007.pdf",
    url: "/sample-pdfs/07_boxed_digital_PO-2026-007.pdf",
  },
  {
    id: "s14",
    label: "PO-2026-014 · Valid Digital PO #2",
    badge: "Valid",
    badgeTone: "emerald",
    hint: "Extra valid PO (₹58,000) for repeat testing",
    filename: "08_sandbox_valid_PO-2026-014.pdf",
    url: "/sample-pdfs/08_sandbox_valid_PO-2026-014.pdf",
  },
  {
    id: "s15",
    label: "PO-2026-015 · Valid Digital PO #3",
    badge: "Valid",
    badgeTone: "emerald",
    hint: "Extra valid PO (₹55,000) for repeat testing",
    filename: "09_sandbox_valid_PO-2026-015.pdf",
    url: "/sample-pdfs/09_sandbox_valid_PO-2026-015.pdf",
  },
  {
    id: "s16",
    label: "PO-2026-016 · Total Mismatch PO #2",
    badge: "Math Error",
    badgeTone: "rose",
    hint: "Extra mismatch PO (printed ₹39,500 vs lines ₹35,000)",
    filename: "10_sandbox_mismatch_PO-2026-016.pdf",
    url: "/sample-pdfs/10_sandbox_mismatch_PO-2026-016.pdf",
  },
];

export const REPLACEMENT_SAMPLES: PreloadedSamplePdf[] = [
  {
    id: "fix-103",
    label: "PO-2026-103 · Corrected (₹19.50 rate)",
    badge: "Fixes Rejected",
    badgeTone: "emerald",
    hint: "Updates MC-305 unit price to approved ₹19.50 rate (₹29,250)",
    filename: "corrected_PO-2026-103.pdf",
    url: "/sample-pdfs/corrected_PO-2026-103.pdf",
  },
  {
    id: "fix-003",
    label: "PO-2026-003 · Corrected (₹1,24,500)",
    badge: "Fixes Math Error",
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
