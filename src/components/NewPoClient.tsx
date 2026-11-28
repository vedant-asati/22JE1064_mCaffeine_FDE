"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { ArrowLeft, FileUp, Loader2, Sparkles } from "lucide-react";
import { PdfPreviewPanel } from "@/components/PdfPreviewPanel";
import {
  PoEditorForm,
  type EditableLineItem,
  type PoEditorInitialValues,
} from "@/components/PoEditorForm";
import { runBrowserTesseractOcr } from "@/lib/browser-ocr";
import { paiseToDecimalString } from "@/lib/money-and-dates";
import {
  BADGE_TONE_CLASSES,
  fetchSampleAsFile,
  NEW_PO_SAMPLES,
  type PreloadedSamplePdf,
} from "@/lib/sample-catalog";

export interface ParseApiResponse {
  storagePath: string;
  originalFilename: string;
  pdfSha256: string;
  readable: boolean;
  extractionMethod: "text_layer" | "manual" | "ocr_tesseract" | "ocr_gemini";
  unreadableReason?: string;
  poNumber: string;
  poDateIso: string;
  vendorName: string;
  documentTotalPaise: number | null;
  lineItems: Array<{
    sku: string;
    description: string;
    quantity: number;
    unitPricePaise: number;
    lineTotalPaise: number;
  }>;
  duplicateFile?: boolean;
  duplicatePo?: boolean;
  duplicateError?: string;
}

export function NewPoClient() {
  const router = useRouter();
  const [stage, setStage] = useState<"upload" | "review">("upload");
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [ocrRunning, setOcrRunning] = useState(false);
  const [aiRunning, setAiRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParseApiResponse | null>(null);
  const [formRevision, setFormRevision] = useState(0);
  const [aiOcrEnabled, setAiOcrEnabled] = useState(false);

  useEffect(() => {
    fetch("/api/settings/ocr")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.aiOcrEnabled === "boolean") {
          setAiOcrEnabled(data.aiOcrEnabled);
        }
      })
      .catch(() => {});
  }, []);

  async function processFile(file: File) {
    setUploadError("");
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setUploadError("Please select a valid .pdf file.");
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      setUploadError("PDF file must be non-empty and at most 5 MB.");
      return;
    }

    setUploading(true);
    setStatusMessage("Uploading PDF to private storage...");
    try {
      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: file.name,
          sizeBytes: file.size,
          contentType: file.type || "application/pdf",
        }),
      });
      const signData = await signRes.json();
      if (!signRes.ok) {
        setUploadError(signData.error || "Could not prepare upload.");
        return;
      }

      const putRes = await fetch(signData.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: file,
      });
      if (!putRes.ok) {
        setUploadError("Failed to upload PDF to storage.");
        return;
      }

      setStatusMessage("Reading PDF text layer...");
      const parseRes = await fetch("/api/pos/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath: signData.storagePath,
          originalFilename: file.name,
        }),
      });
      const parseData = (await parseRes.json()) as ParseApiResponse & { error?: string };
      if (!parseRes.ok) {
        setUploadError(parseData.error || "Failed to parse uploaded PDF.");
        return;
      }

      setSelectedFile(file);
      setParsed(parseData);
      setFormRevision((r) => r + 1);
      setStage("review");
    } catch {
      setUploadError("Network error while uploading or reading PDF.");
    } finally {
      setUploading(false);
      setStatusMessage("");
    }
  }

  function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void processFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  }

  async function handleSamplePick(sample: PreloadedSamplePdf) {
    if (uploading) return;
    setUploadError("");
    setStatusMessage(`Loading sample PDF (${sample.filename})...`);
    try {
      const file = await fetchSampleAsFile(sample);
      await processFile(file);
    } catch {
      setUploadError(`Failed to load pre-loaded sample (${sample.filename}).`);
      setStatusMessage("");
    }
  }

  async function handleRunLocalOcr() {
    if (!parsed || !selectedFile) return;
    setOcrRunning(true);
    setSaveError("");
    setStatusMessage("Starting local browser OCR...");
    try {
      const ocrPages = await runBrowserTesseractOcr(selectedFile, (msg) =>
        setStatusMessage(msg)
      );
      if (ocrPages.length === 0) {
        setSaveError(
          "Local OCR found no readable text regions. Try AI OCR (if enabled) or enter fields manually."
        );
        return;
      }
      setStatusMessage("Validating local OCR extraction...");
      const ocrRes = await fetch("/api/pos/parse-ocr-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath: parsed.storagePath,
          originalFilename: parsed.originalFilename,
          pages: ocrPages,
        }),
      });
      const ocrData = await ocrRes.json();
      if (!ocrRes.ok) {
        setSaveError(ocrData.error || "Local OCR parsing failed.");
        return;
      }
      setParsed(ocrData as ParseApiResponse);
      setFormRevision((r) => r + 1);
    } catch {
      setSaveError(
        "Local browser OCR failed to run (offline/worker error). Try AI OCR or enter details manually."
      );
    } finally {
      setOcrRunning(false);
      setStatusMessage("");
    }
  }

  async function handleRetryWithAi() {
    if (!parsed) return;
    setAiRunning(true);
    setSaveError("");
    try {
      const res = await fetch("/api/pos/ocr-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath: parsed.storagePath,
          originalFilename: parsed.originalFilename,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data.error || "AI OCR fallback failed.");
        return;
      }
      setParsed(data as ParseApiResponse);
      setFormRevision((r) => r + 1);
    } catch {
      setSaveError("Network error while running AI OCR fallback.");
    } finally {
      setAiRunning(false);
    }
  }

  function resetToUpload() {
    setStage("upload");
    setSelectedFile(null);
    setParsed(null);
    setSaveError("");
    setUploadError("");
    setStatusMessage("");
  }

  async function saveDraft(payload: {
    poNumber: string;
    poDate: string;
    vendorName: string;
    documentTotal: string;
    lineItems: EditableLineItem[];
  }): Promise<string | null> {
    if (!parsed) return null;
    setSaving(true);
    setSaveError("");
    try {
      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          extractionMethod: parsed.extractionMethod,
          pdfStoragePath: parsed.storagePath,
          pdfOriginalName: parsed.originalFilename,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSaveError(data.error || "Failed to save Purchase Order.");
        return null;
      }
      return data.id as string;
    } catch {
      setSaveError("Network or server error while saving Purchase Order.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveDraftOnly(payload: {
    poNumber: string;
    poDate: string;
    vendorName: string;
    documentTotal: string;
    lineItems: EditableLineItem[];
  }) {
    const id = await saveDraft(payload);
    if (id) {
      router.push(`/pos/${id}`);
      router.refresh();
    }
  }

  async function handleSaveAndSubmit(payload: {
    poNumber: string;
    poDate: string;
    vendorName: string;
    documentTotal: string;
    lineItems: EditableLineItem[];
  }) {
    const id = await saveDraft(payload);
    if (!id) return;

    setSaving(true);
    try {
      const subRes = await fetch(`/api/pos/${id}/submit`, { method: "POST" });
      const subData = await subRes.json();
      if (!subRes.ok) {
        const msg = subData.error || "Saved as Draft, but submit failed.";
        router.push(`/pos/${id}?submitError=${encodeURIComponent(msg)}`);
        return;
      }
      router.push(`/pos/${id}`);
      router.refresh();
    } catch {
      router.push(
        `/pos/${id}?submitError=${encodeURIComponent(
          "Saved as Draft, but a network error occurred while submitting."
        )}`
      );
    } finally {
      setSaving(false);
    }
  }

  const initialEditorValues: PoEditorInitialValues | null = parsed
    ? {
        poNumber: parsed.poNumber,
        poDate: parsed.poDateIso,
        vendorName: parsed.vendorName,
        documentTotal:
          parsed.documentTotalPaise !== null
            ? paiseToDecimalString(parsed.documentTotalPaise)
            : "",
        extractionMethod: parsed.extractionMethod,
        lineItems: parsed.lineItems.map((l) => ({
          sku: l.sku,
          description: l.description,
          quantity: String(l.quantity),
          unitPrice: paiseToDecimalString(l.unitPricePaise),
          lineTotal: paiseToDecimalString(l.lineTotalPaise),
        })),
      }
    : null;

  const ocrTitle =
    parsed?.extractionMethod === "ocr_tesseract"
      ? "Extracted via Local Browser OCR — Verify Before Submitting"
      : parsed?.extractionMethod === "ocr_gemini"
      ? "Extracted via Gemini AI OCR — Verify Before Submitting"
      : parsed && !parsed.readable
      ? "Text layer unavailable — fill manually or run OCR / Gemini AI"
      : undefined;

  const ocrBanner =
    parsed?.extractionMethod === "ocr_tesseract"
      ? "Private local OCR finished in your browser. Verify all numbers and line items against the PDF preview — or try Gemini AI OCR if anything is missing."
      : parsed?.extractionMethod === "ocr_gemini"
      ? "Extracted visually via Gemini AI OCR. Verify every line item and total against the PDF preview before submitting."
      : parsed && !parsed.readable
      ? `${parsed.unreadableReason} Enter details manually below, or use Local Browser OCR (private, in-browser) or Gemini AI OCR.`
      : undefined;

  const showOcrActionControls =
    parsed && parsed.extractionMethod !== "text_layer" && !parsed.duplicateFile;

  const ocrActionButtons = showOcrActionControls ? (
    <>
      {selectedFile && (
        <button
          type="button"
          disabled={ocrRunning || aiRunning || saving}
          onClick={handleRunLocalOcr}
          title="Runs Tesseract OCR locally in your browser (no external upload)"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
        >
          {ocrRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {ocrRunning
            ? statusMessage || "Running Local OCR..."
            : parsed?.extractionMethod === "ocr_tesseract"
            ? "Re-run Local OCR (In-browser)"
            : "Run Local OCR (In-browser)"}
        </button>
      )}
      {aiOcrEnabled ? (
        <button
          type="button"
          disabled={ocrRunning || aiRunning || saving}
          onClick={handleRetryWithAi}
          title="Sends this PDF to Google Gemini API for structured OCR extraction"
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
        >
          {aiRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {aiRunning
            ? "Running AI OCR..."
            : parsed?.extractionMethod === "ocr_gemini"
            ? "Re-run AI OCR (Gemini)"
            : "Retry with AI OCR (Gemini)"}
        </button>
      ) : (
        <span className="text-[11px] font-medium text-amber-800/80">
          AI OCR (Gemini) is disabled by admin — use Local OCR or manual entry.
        </span>
      )}
    </>
  ) : null;

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Dashboard
          </Link>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Upload &amp; Review Purchase Order
            </h1>
            <p className="text-xs text-slate-500">
              Text layer runs first, followed by private browser OCR for scans and server verification.
            </p>
          </div>
        </div>

        {stage === "upload" && (
          <div className="mx-auto max-w-4xl space-y-6">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setDragging(false);
                }
              }}
              onDrop={handleDrop}
              className={`rounded-xl border-2 border-dashed p-10 text-center shadow-sm transition ${
                dragging
                  ? "border-slate-900 bg-slate-100"
                  : "border-slate-300 bg-white"
              }`}
            >
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-700">
                {uploading ? (
                  <Loader2 className="h-6 w-6 animate-spin" />
                ) : (
                  <FileUp className="h-6 w-6" />
                )}
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                Drag &amp; drop a Purchase Order PDF here, or choose a file (max 5 MB)
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Digital PDFs extract instantly. Scans default safely to manual entry with optional browser OCR or AI fallback.
              </p>

              {statusMessage && (
                <p className="mt-3 text-xs font-semibold text-slate-700">
                  {statusMessage}
                </p>
              )}

              {uploadError && (
                <div className="mx-auto mt-4 max-w-md rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                  {uploadError}
                </div>
              )}

              <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">
                <span>{uploading ? "Processing PDF..." : "Choose PDF File"}</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={uploading}
                  onChange={handleFileSelect}
                  className="hidden"
                />
              </label>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Quick-Test Pre-Loaded PO PDFs (No Download Required)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Click any sample below to run the real signed upload, extraction, and validation flow immediately.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {NEW_PO_SAMPLES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={uploading}
                    onClick={() => void handleSamplePick(sample)}
                    className="flex flex-col items-start rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-left transition hover:border-slate-400 hover:bg-white disabled:opacity-50"
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">
                        {sample.label}
                      </span>
                      <span
                        className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          BADGE_TONE_CLASSES[sample.badgeTone]
                        }`}
                      >
                        {sample.badge}
                      </span>
                    </div>
                    <span className="mt-1 text-[11px] text-slate-600">
                      {sample.hint}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {stage === "review" && parsed && initialEditorValues && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  Uploaded: <strong>{parsed.originalFilename}</strong>
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  SHA-256: {parsed.pdfSha256.slice(0, 12)}…
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {ocrActionButtons}
                <button
                  type="button"
                  onClick={resetToUpload}
                  className="font-semibold text-slate-600 underline hover:text-slate-900"
                >
                  Discard / Upload a different PDF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div className="order-2 lg:order-1 lg:col-span-7">
                <PoEditorForm
                  key={formRevision}
                  initial={initialEditorValues}
                  duplicateFileError={
                    parsed.duplicateFile ? parsed.duplicateError : undefined
                  }
                  duplicatePoError={
                    !parsed.duplicateFile && parsed.duplicatePo
                      ? parsed.duplicateError
                      : undefined
                  }
                  unreadableTitle={ocrTitle}
                  unreadableNotice={ocrBanner}
                  unreadableActions={ocrActionButtons}
                  submitLabel="Save as Draft"
                  busy={saving || aiRunning || ocrRunning}
                  serverError={saveError}
                  onDiscardUpload={resetToUpload}
                  onSaveDraft={handleSaveDraftOnly}
                  onSaveAndSubmit={handleSaveAndSubmit}
                />
              </div>
              <div className="order-1 lg:order-2 lg:col-span-5">
                <PdfPreviewPanel
                  previewUrl={`/api/uploads/preview?path=${encodeURIComponent(
                    parsed.storagePath
                  )}`}
                  filename={parsed.originalFilename}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
