"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent } from "react";
import { ArrowLeft, FileUp, Loader2 } from "lucide-react";
import { PdfPreviewPanel } from "@/components/PdfPreviewPanel";
import {
  PoEditorForm,
  type EditableLineItem,
  type PoEditorInitialValues,
} from "@/components/PoEditorForm";
import { paiseToDecimalString } from "@/lib/money-and-dates";

interface ParseApiResponse {
  storagePath: string;
  originalFilename: string;
  pdfSha256: string;
  readable: boolean;
  extractionMethod: "text_layer" | "manual";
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
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [parsed, setParsed] = useState<ParseApiResponse | null>(null);

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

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

      const parseRes = await fetch("/api/pos/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath: signData.storagePath,
          originalFilename: file.name,
        }),
      });
      const parseData = await parseRes.json();
      if (!parseRes.ok) {
        setUploadError(parseData.error || "Failed to parse uploaded PDF.");
        return;
      }

      setParsed(parseData);
      setStage("review");
    } catch {
      setUploadError("Network error while uploading or reading PDF.");
    } finally {
      setUploading(false);
    }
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
        setSaveError(subData.error || "Saved as Draft, but submit failed.");
        router.push(`/pos/${id}`);
        return;
      }
      router.push(`/pos/${id}`);
      router.refresh();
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
              PDFs are hashed (SHA-256), stored in private object storage, and checked on the server.
            </p>
          </div>
        </div>

        {stage === "upload" && (
          <div className="mx-auto max-w-3xl rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center shadow-sm">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-700">
              {uploading ? (
                <Loader2 className="h-6 w-6 animate-spin" />
              ) : (
                <FileUp className="h-6 w-6" />
              )}
            </div>
            <h2 className="text-base font-semibold text-slate-900">
              Select a Purchase Order PDF (max 5 MB)
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Digital PDFs auto-fill header and line items. Scans/garbled PDFs open manual entry with side-by-side preview.
            </p>

            {uploadError && (
              <div className="mx-auto mt-4 max-w-md rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                {uploadError}
              </div>
            )}

            <label className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">
              <span>{uploading ? "Uploading & Reading PDF..." : "Choose PDF File"}</span>
              <input
                type="file"
                accept="application/pdf,.pdf"
                disabled={uploading}
                onChange={handleFileSelect}
                className="hidden"
              />
            </label>
          </div>
        )}

        {stage === "review" && parsed && initialEditorValues && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span>
                  Uploaded: <strong>{parsed.originalFilename}</strong>
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  SHA-256: {parsed.pdfSha256.slice(0, 12)}…
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStage("upload");
                  setParsed(null);
                  setSaveError("");
                }}
                className="font-semibold text-slate-600 underline hover:text-slate-900"
              >
                Discard / Upload a different PDF
              </button>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div className="order-2 lg:order-1 lg:col-span-7">
                <PoEditorForm
                  initial={initialEditorValues}
                  duplicateFileError={
                    parsed.duplicateFile ? parsed.duplicateError : undefined
                  }
                  duplicatePoError={
                    !parsed.duplicateFile && parsed.duplicatePo
                      ? parsed.duplicateError
                      : undefined
                  }
                  unreadableNotice={!parsed.readable ? parsed.unreadableReason : undefined}
                  submitLabel="Save as Draft"
                  busy={saving}
                  serverError={saveError}
                  onSaveDraft={handleSaveDraftOnly}
                  onSaveAndSubmit={handleSaveAndSubmit}
                />
              </div>
              <div className="order-1 lg:order-2 lg:col-span-5">
                <PdfPreviewPanel
                  previewUrl={`/api/uploads/preview?path=${encodeURIComponent(parsed.storagePath)}`}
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
