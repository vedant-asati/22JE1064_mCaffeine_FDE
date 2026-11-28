"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileText,
  FileUp,
  Loader2,
  Lock,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { AuthUser } from "@/lib/auth";
import { runBrowserTesseractOcr } from "@/lib/browser-ocr";
import {
  formatExtractionMethod,
  formatIsoToDisplayDate,
  formatPaiseToInr,
  paiseToDecimalString,
  type PoCheckResult,
} from "@/lib/money-and-dates";
import {
  fetchSampleAsFile,
  REPLACEMENT_SAMPLES,
  type PreloadedSamplePdf,
} from "@/lib/sample-catalog";
import type { ParseApiResponse } from "./NewPoClient";
import { PdfPreviewPanel } from "./PdfPreviewPanel";
import { PoEditorForm, type EditableLineItem } from "./PoEditorForm";
import { StatusBadge } from "./StatusBadge";

interface PoDetailProps {
  user: AuthUser;
  initialError?: string;
  detail: {
    po: {
      id: string;
      poNumber: string;
      poDate: string;
      vendorName: string;
      documentTotalPaise: number;
      calculatedTotalPaise: number;
      totalsMatch: boolean | null;
      extractionMethod: string;
      status: string;
      creatorId: string;
      creatorUsername: string;
      creatorDisplayName: string;
      pdfOriginalName: string;
      rejectionReason: string | null;
      createdAt: string;
      updatedAt: string;
    };
    lineItems: Array<{
      id: string;
      lineOrder: number;
      sku: string;
      description: string;
      quantity: string;
      unitPricePaise: number;
      lineTotalPaise: number;
    }>;
    documentVersions: Array<{
      id: string;
      versionNumber: number;
      pdfStoragePath: string;
      pdfOriginalName: string;
      pdfSha256: string;
      uploadedByUsername: string;
      note: string | null;
      createdAt: string;
    }>;
    history: Array<{
      id: string;
      actorId: string;
      actorUsername: string;
      action: string;
      fromStatus: string | null;
      toStatus: string;
      remark: string | null;
      createdAt: string;
    }>;
    checks: PoCheckResult;
  };
}

export function PoDetailClient({ user, detail, initialError }: PoDetailProps) {
  const router = useRouter();
  const { po, lineItems, documentVersions, history, checks } = detail;

  const [busy, setBusy] = useState(false);
  const [replacingPdf, setReplacingPdf] = useState(false);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrStatus, setOcrStatus] = useState("");
  const [aiRunning, setAiRunning] = useState(false);
  const [aiOcrEnabled, setAiOcrEnabled] = useState(false);
  const [errorMsg, setErrorMsg] = useState(initialError ?? "");
  const [rejectFieldError, setRejectFieldError] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [approveRemark, setApproveRemark] = useState("");
  const [confirmDecision, setConfirmDecision] = useState<"APPROVE" | "REJECT" | null>(
    null
  );

  // Staged replacement PDF (before Save Changes / Save & Submit)
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [stagedReplacement, setStagedReplacement] =
    useState<ParseApiResponse | null>(null);
  const [editorInitial, setEditorInitial] = useState(() => ({
    poNumber: po.poNumber,
    poDate: po.poDate,
    vendorName: po.vendorName,
    documentTotal: paiseToDecimalString(po.documentTotalPaise),
    extractionMethod: po.extractionMethod,
    lineItems: lineItems.map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPrice: paiseToDecimalString(l.unitPricePaise),
      lineTotal: paiseToDecimalString(l.lineTotalPaise),
    })),
  }));
  const [formRevision, setFormRevision] = useState(0);
  const lastUpdatedAtRef = useRef(po.updatedAt);

  useEffect(() => {
    if (lastUpdatedAtRef.current === po.updatedAt) return;
    lastUpdatedAtRef.current = po.updatedAt;
    setEditorInitial({
      poNumber: po.poNumber,
      poDate: po.poDate,
      vendorName: po.vendorName,
      documentTotal: paiseToDecimalString(po.documentTotalPaise),
      extractionMethod: po.extractionMethod,
      lineItems: lineItems.map((l) => ({
        sku: l.sku,
        description: l.description,
        quantity: l.quantity,
        unitPrice: paiseToDecimalString(l.unitPricePaise),
        lineTotal: paiseToDecimalString(l.lineTotalPaise),
      })),
    });
    setFormRevision((r) => r + 1);
  }, [po.updatedAt, po.poNumber, po.poDate, po.vendorName, po.documentTotalPaise, po.extractionMethod, lineItems]);

  const isOwner = po.creatorId === user.id;
  const isCreator = user.roles.includes("CREATOR");
  const isApprover = user.roles.includes("APPROVER");

  const canCreatorEdit =
    isOwner && isCreator && (po.status === "DRAFT" || po.status === "REJECTED");
  const canApproverDecide =
    isApprover && !isOwner && po.status === "SUBMITTED";
  const isSelfSubmittedBlock =
    isApprover && isOwner && po.status === "SUBMITTED";

  useEffect(() => {
    if (!canCreatorEdit) return;
    fetch("/api/settings/ocr")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.aiOcrEnabled === "boolean") {
          setAiOcrEnabled(data.aiOcrEnabled);
        }
      })
      .catch(() => {});
  }, [canCreatorEdit]);

  async function processReplacementFile(file: File) {
    setErrorMsg("");
    setSavedNotice("");
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setErrorMsg("Replacement file must be a valid .pdf.");
      return;
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      setErrorMsg("Replacement PDF must be non-empty and at most 5 MB.");
      return;
    }

    setReplacingPdf(true);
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
        setErrorMsg(signData.error || "Could not prepare replacement upload.");
        return;
      }

      const putRes = await fetch(signData.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: file,
      });
      if (!putRes.ok) {
        setErrorMsg("Failed to upload replacement PDF.");
        return;
      }

      const parseRes = await fetch("/api/pos/parse", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath: signData.storagePath,
          originalFilename: file.name,
          excludePoId: po.id,
        }),
      });
      const parseData = (await parseRes.json()) as ParseApiResponse & { error?: string };
      if (!parseRes.ok) {
        setErrorMsg(parseData.error || "Failed to read replacement PDF.");
        return;
      }

      setStagedFile(file);
      setStagedReplacement(parseData);
      setSavedNotice(
        `Staged replacement PDF (${file.name}). Click "Save Changes" to record the new version.`
      );
    } catch {
      setErrorMsg("Network error while uploading replacement PDF.");
    } finally {
      setReplacingPdf(false);
    }
  }

  function handleReplacePdfSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void processReplacementFile(file);
  }

  async function handleSampleReplacementPick(sample: PreloadedSamplePdf) {
    if (replacingPdf || busy) return;
    setErrorMsg("");
    try {
      const file = await fetchSampleAsFile(sample);
      await processReplacementFile(file);
    } catch {
      setErrorMsg(`Failed to load corrected sample PDF (${sample.filename}).`);
    }
  }

  async function handleRunReplacementLocalOcr() {
    if (!stagedReplacement || !stagedFile) return;
    setOcrRunning(true);
    setErrorMsg("");
    setOcrStatus("Starting local browser OCR...");
    try {
      const ocrPages = await runBrowserTesseractOcr(stagedFile, (msg) =>
        setOcrStatus(msg)
      );
      if (ocrPages.length === 0) {
        setErrorMsg("Local OCR found no readable text regions in replacement PDF.");
        return;
      }
      setOcrStatus("Validating local OCR extraction...");
      const ocrRes = await fetch("/api/pos/parse-ocr-items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath: stagedReplacement.storagePath,
          originalFilename: stagedReplacement.originalFilename,
          excludePoId: po.id,
          pages: ocrPages,
        }),
      });
      const data = await ocrRes.json();
      if (!ocrRes.ok) {
        setErrorMsg(data.error || "Local OCR parsing failed.");
        return;
      }
      setStagedReplacement(data as ParseApiResponse);
      setSavedNotice(
        'Local OCR complete. Click "Apply extracted fields to form" if you want to populate them.'
      );
    } catch {
      setErrorMsg("Local browser OCR failed to run on replacement PDF.");
    } finally {
      setOcrRunning(false);
      setOcrStatus("");
    }
  }

  async function handleRetryReplacementWithAi() {
    if (!stagedReplacement) return;
    setAiRunning(true);
    setErrorMsg("");
    try {
      const res = await fetch("/api/pos/ocr-ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          storagePath: stagedReplacement.storagePath,
          originalFilename: stagedReplacement.originalFilename,
          excludePoId: po.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "AI OCR fallback failed.");
        return;
      }
      setStagedReplacement(data as ParseApiResponse);
      setSavedNotice(
        'AI OCR complete. Click "Apply extracted fields to form" if you want to populate them.'
      );
    } catch {
      setErrorMsg("Network error while running AI OCR fallback.");
    } finally {
      setAiRunning(false);
    }
  }

  function applyReplacementExtractedFields() {
    if (!stagedReplacement) return;
    setEditorInitial({
      poNumber: stagedReplacement.poNumber || po.poNumber,
      poDate: stagedReplacement.poDateIso || po.poDate,
      vendorName: stagedReplacement.vendorName || po.vendorName,
      documentTotal:
        stagedReplacement.documentTotalPaise !== null
          ? paiseToDecimalString(stagedReplacement.documentTotalPaise)
          : paiseToDecimalString(po.documentTotalPaise),
      extractionMethod: stagedReplacement.extractionMethod,
      lineItems:
        stagedReplacement.lineItems.length > 0
          ? stagedReplacement.lineItems.map((l) => ({
              sku: l.sku,
              description: l.description,
              quantity: String(l.quantity),
              unitPrice: paiseToDecimalString(l.unitPricePaise),
              lineTotal: paiseToDecimalString(l.lineTotalPaise),
            }))
          : editorInitial.lineItems,
    });
    setFormRevision((r) => r + 1);
    setSavedNotice("Applied extracted fields from replacement PDF. Review and save.");
  }

  async function handleSaveEdits(payload: {
    poNumber: string;
    poDate: string;
    vendorName: string;
    documentTotal: string;
    lineItems: EditableLineItem[];
  }) {
    setBusy(true);
    setErrorMsg("");
    setSavedNotice("");
    try {
      const bodyPayload = stagedReplacement
        ? {
            ...payload,
            pdfStoragePath: stagedReplacement.storagePath,
            pdfOriginalName: stagedReplacement.originalFilename,
            extractionMethod: stagedReplacement.extractionMethod,
          }
        : payload;

      const res = await fetch(`/api/pos/${po.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to update Purchase Order.");
        return;
      }
      setStagedReplacement(null);
      setStagedFile(null);
      setSavedNotice("Changes saved.");
      router.refresh();
    } catch {
      setErrorMsg("Network or server error while saving changes.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAndSubmit(payload: {
    poNumber: string;
    poDate: string;
    vendorName: string;
    documentTotal: string;
    lineItems: EditableLineItem[];
  }) {
    setBusy(true);
    setErrorMsg("");
    setSavedNotice("");
    try {
      const bodyPayload = stagedReplacement
        ? {
            ...payload,
            pdfStoragePath: stagedReplacement.storagePath,
            pdfOriginalName: stagedReplacement.originalFilename,
            extractionMethod: stagedReplacement.extractionMethod,
          }
        : payload;

      const patchRes = await fetch(`/api/pos/${po.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyPayload),
      });
      const patchData = await patchRes.json();
      if (!patchRes.ok) {
        setErrorMsg(patchData.error || "Failed to save changes.");
        return;
      }

      // Clear staged replacement immediately once PATCH persists the new PDF version
      setStagedReplacement(null);
      setStagedFile(null);

      const subRes = await fetch(`/api/pos/${po.id}/submit`, {
        method: "POST",
      });
      const subData = await subRes.json();
      if (!subRes.ok) {
        setErrorMsg(subData.error || "Submit blocked due to validation errors.");
        router.refresh();
        return;
      }

      router.refresh();
    } catch {
      setErrorMsg("Network or server error while saving or submitting.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove() {
    setBusy(true);
    setErrorMsg("");
    try {
      const res = await fetch(`/api/pos/${po.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remark: approveRemark }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Approval failed.");
        return;
      }
      router.refresh();
    } catch {
      setErrorMsg("Network or server error while approving Purchase Order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReject() {
    if (!rejectReason.trim()) {
      const msg = "Please enter a rejection reason before rejecting.";
      setRejectFieldError(msg);
      setErrorMsg(msg);
      return;
    }
    setBusy(true);
    setErrorMsg("");
    setRejectFieldError("");
    try {
      const res = await fetch(`/api/pos/${po.id}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: rejectReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Rejection failed.");
        return;
      }
      router.refresh();
    } catch {
      setErrorMsg("Network or server error while rejecting Purchase Order.");
    } finally {
      setBusy(false);
    }
  }

  const previewUrl = stagedReplacement
    ? `/api/uploads/preview?path=${encodeURIComponent(stagedReplacement.storagePath)}`
    : `/api/pos/${po.id}/pdf?v=${encodeURIComponent(po.updatedAt)}`;

  const previewFilename = stagedReplacement
    ? `${stagedReplacement.originalFilename} (pending save)`
    : po.pdfOriginalName;

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-mono text-xl font-bold text-slate-900">
                  {po.poNumber}
                </h1>
                <StatusBadge status={po.status} />
                <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">
                  {formatExtractionMethod(po.extractionMethod)}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Created by @{po.creatorUsername} ({po.creatorDisplayName})
                {isOwner && (
                  <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                    You
                  </span>
                )}
              </p>
            </div>
          </div>
        </div>

        {po.status === "REJECTED" && po.rejectionReason && (
          <div className="flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900">
            <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="font-semibold">Rejected by Finance</p>
              <p className="mt-0.5">{po.rejectionReason}</p>
            </div>
          </div>
        )}

        {!canCreatorEdit && isOwner && po.status === "SUBMITTED" && (
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700">
            <Lock className="h-4 w-4 shrink-0 text-slate-500" />
            <span>
              <strong>Locked for editing:</strong> This PO is awaiting Finance approval.
            </span>
          </div>
        )}

        {po.status === "APPROVED" && (
          <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>
              <strong>Approved &amp; Finalized:</strong> This PO is permanently locked.
            </span>
          </div>
        )}

        {savedNotice && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800">
            {savedNotice}
          </div>
        )}

        {isSelfSubmittedBlock && (
          <div className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <Lock className="h-5 w-5 shrink-0 text-amber-600" />
            <p>
              <strong>Self-approval blocked:</strong> You created this PO, so another Approver must approve or reject it.
            </p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          <div className="order-2 space-y-6 lg:order-1 lg:col-span-7">
            {canCreatorEdit ? (
              <div className="space-y-4">
                <div className="space-y-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-800">
                        Attached PDF: {stagedReplacement ? stagedReplacement.originalFilename : po.pdfOriginalName}
                      </p>
                      <p className="text-slate-500">
                        Need to attach a corrected vendor PDF? Replacing keeps full version history.
                      </p>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50">
                      {replacingPdf ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileUp className="h-3.5 w-3.5" />
                      )}
                      <span>{replacingPdf ? "Uploading..." : "Replace PDF"}</span>
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        disabled={replacingPdf || busy}
                        onChange={handleReplacePdfSelect}
                        className="hidden"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
                    <span className="text-[11px] font-semibold text-slate-500">
                      Quick-load corrected PDF:
                    </span>
                    {REPLACEMENT_SAMPLES.map((sample) => (
                      <button
                        key={sample.id}
                        type="button"
                        disabled={replacingPdf || busy}
                        onClick={() => void handleSampleReplacementPick(sample)}
                        title={sample.hint}
                        className="rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                      >
                        {sample.label}
                      </button>
                    ))}
                  </div>
                </div>

                {stagedReplacement && (
                  <div
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
                      stagedReplacement.duplicateFile
                        ? "border-rose-300 bg-rose-50 text-rose-900"
                        : "border-indigo-200 bg-indigo-50 text-indigo-900"
                    }`}
                  >
                    <div>
                      <p className="font-semibold">
                        Replacement PDF ready ({formatExtractionMethod(stagedReplacement.extractionMethod)})
                      </p>
                      <p className="mt-0.5">
                        {stagedReplacement.duplicateFile
                          ? `${stagedReplacement.duplicateError} (Saving will be blocked if this file belongs to another PO.)`
                          : stagedReplacement.readable
                          ? "Extracted values are ready. Apply them to overwrite the form, or keep your manual edits."
                          : "No usable text layer found. Run Local OCR, try AI OCR (if enabled), or preview on the right and edit manually."}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {stagedReplacement.readable && (
                        <button
                          type="button"
                          onClick={applyReplacementExtractedFields}
                          className="rounded-lg bg-indigo-700 px-3 py-1.5 font-semibold text-white hover:bg-indigo-800"
                        >
                          Apply extracted fields to form
                        </button>
                      )}
                      {stagedReplacement.extractionMethod !== "text_layer" &&
                        !stagedReplacement.duplicateFile &&
                        stagedFile && (
                          <button
                            type="button"
                            disabled={ocrRunning || aiRunning}
                            onClick={handleRunReplacementLocalOcr}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                          >
                            {ocrRunning && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                            {ocrRunning
                              ? ocrStatus || "Running Local OCR..."
                              : "Run Local OCR (In-browser)"}
                          </button>
                        )}
                      {stagedReplacement.extractionMethod !== "text_layer" &&
                        !stagedReplacement.duplicateFile &&
                        aiOcrEnabled && (
                          <button
                            type="button"
                            disabled={aiRunning || ocrRunning}
                            onClick={handleRetryReplacementWithAi}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1.5 font-semibold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            {aiRunning ? "Running AI..." : "Retry with AI OCR"}
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => {
                          setStagedReplacement(null);
                          setStagedFile(null);
                        }}
                        className="font-semibold text-slate-600 underline"
                      >
                        Cancel replacement
                      </button>
                    </div>
                  </div>
                )}

                <PoEditorForm
                  key={formRevision}
                  initial={editorInitial}
                  duplicateFileError={
                    stagedReplacement?.duplicateFile
                      ? stagedReplacement.duplicateError
                      : undefined
                  }
                  duplicatePoError={
                    !stagedReplacement?.duplicateFile && stagedReplacement?.duplicatePo
                      ? stagedReplacement.duplicateError
                      : undefined
                  }
                  submitLabel="Save Changes"
                  submitAndSendLabel={
                    po.status === "REJECTED"
                      ? "Save & Resubmit for Approval"
                      : "Save & Submit for Approval"
                  }
                  busy={busy || replacingPdf || aiRunning || ocrRunning}
                  serverError={errorMsg}
                  onSaveDraft={handleSaveEdits}
                  onSaveAndSubmit={handleSaveAndSubmit}
                />
              </div>
            ) : (
              <div className="space-y-5">
                {errorMsg && (
                  <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm font-medium text-rose-800">
                    {errorMsg}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2">
                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-500">
                      PO Date
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {formatIsoToDisplayDate(po.poDate)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-500">
                      Vendor
                    </div>
                    <div className="mt-1 text-sm font-semibold text-slate-900">
                      {po.vendorName}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-500">
                      Printed PO Total
                    </div>
                    <div className="mt-1 text-sm font-bold text-slate-900">
                      {formatPaiseToInr(po.documentTotalPaise)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-500">
                      Server Math Check
                    </div>
                    <div className="mt-1 text-xs font-semibold">
                      {checks.totalsMatch === true && (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
                          <CheckCircle2 className="h-4 w-4" /> Totals match (
                          {formatPaiseToInr(checks.calculatedTotalPaise)})
                        </span>
                      )}
                      {checks.totalsMatch === false && (
                        <span className="inline-flex items-center gap-1 text-rose-700">
                          <AlertTriangle className="h-4 w-4" /> Mismatch (Sum:{" "}
                          {formatPaiseToInr(checks.calculatedTotalPaise)})
                        </span>
                      )}
                      {checks.totalsMatch === null && (
                        <span className="inline-flex items-center gap-1 text-amber-700">
                          <AlertTriangle className="h-4 w-4" /> Line items not checked
                        </span>
                      )}
                      {lineItems.length > 0 && (
                        <div className="mt-0.5 text-[11px] font-normal text-slate-600">
                          {checks.lineErrors.length === 0 ? (
                            `All ${lineItems.length} line item(s) verified (qty × price = amount)`
                          ) : (
                            <span className="text-rose-700">
                              {checks.lineErrors
                                .map((le) => `Line ${le.index + 1}: ${le.message}`)
                                .join(" · ")}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <div className="border-b border-slate-200 px-5 py-3 text-sm font-semibold text-slate-800">
                    Line Items ({lineItems.length})
                  </div>
                  {lineItems.length === 0 ? (
                    <div className="p-5 text-sm text-amber-700">
                      No line items recorded — Line items not checked.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[540px] text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase text-slate-500">
                          <tr>
                            <th className="px-4 py-2.5">SKU</th>
                            <th className="px-4 py-2.5">Description</th>
                            <th className="px-4 py-2.5 text-right">Qty</th>
                            <th className="px-4 py-2.5 text-right">Unit Price</th>
                            <th className="px-4 py-2.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {lineItems.map((l) => (
                            <tr key={l.id}>
                              <td className="px-4 py-2.5 font-mono text-xs font-semibold">
                                {l.sku}
                              </td>
                              <td className="px-4 py-2.5">{l.description}</td>
                              <td className="px-4 py-2.5 text-right">{l.quantity}</td>
                              <td className="px-4 py-2.5 text-right">
                                {formatPaiseToInr(l.unitPricePaise)}
                              </td>
                              <td className="px-4 py-2.5 text-right font-semibold">
                                {formatPaiseToInr(l.lineTotalPaise)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {canApproverDecide && (
                  <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                    <h3 className="text-sm font-bold text-slate-900">
                      Finance Decision
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Verify extracted totals and line items against the PDF preview before deciding.
                    </p>
                    <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
                        <label className="block text-xs font-semibold text-emerald-900">
                          Approval Remark (optional)
                        </label>
                        <input
                          type="text"
                          value={approveRemark}
                          onChange={(e) => setApproveRemark(e.target.value)}
                          placeholder="e.g. Verified rates against contract"
                          className="mt-1.5 w-full rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm"
                        />
                        {confirmDecision === "APPROVE" ? (
                          <div className="mt-3 space-y-2 rounded-lg border border-emerald-300 bg-white p-2.5">
                            <p className="text-xs font-semibold text-emerald-900">
                              Confirm final approval? Approved POs are locked permanently.
                            </p>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  await handleApprove();
                                  setConfirmDecision(null);
                                }}
                                className="flex-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                              >
                                {busy ? "Processing..." : "Confirm Approve"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDecision(null)}
                                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setErrorMsg("");
                              setConfirmDecision("APPROVE");
                            }}
                            className="mt-3 w-full rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            Approve Purchase Order
                          </button>
                        )}
                      </div>

                      <div className="rounded-lg border border-rose-200 bg-rose-50/40 p-4">
                        <label className="block text-xs font-semibold text-rose-900">
                          Rejection Reason (required) *
                        </label>
                        <textarea
                          rows={2}
                          value={rejectReason}
                          onChange={(e) => {
                            setRejectReason(e.target.value);
                            if (rejectFieldError) setRejectFieldError("");
                          }}
                          placeholder="e.g. Unit price does not match vendor quote"
                          className="mt-1.5 w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm"
                        />
                        {rejectFieldError && (
                          <p className="mt-1 text-xs font-medium text-rose-700">
                            {rejectFieldError}
                          </p>
                        )}
                        {confirmDecision === "REJECT" ? (
                          <div className="mt-3 space-y-2 rounded-lg border border-rose-300 bg-white p-2.5">
                            <p className="text-xs font-semibold text-rose-900">
                              Confirm rejecting this PO back to the creator?
                            </p>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  await handleReject();
                                  setConfirmDecision(null);
                                }}
                                className="flex-1 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                              >
                                {busy ? "Processing..." : "Confirm Reject"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmDecision(null)}
                                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (!rejectReason.trim()) {
                                const msg = "Please enter a rejection reason before rejecting.";
                                setRejectFieldError(msg);
                                setErrorMsg(msg);
                                return;
                              }
                              setRejectFieldError("");
                              setErrorMsg("");
                              setConfirmDecision("REJECT");
                            }}
                            className="mt-3 w-full rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                          >
                            Reject Purchase Order
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Document Version History */}
            {documentVersions.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <FileText className="h-4 w-4 text-slate-500" /> PDF Version History ({documentVersions.length})
                </h3>
                <div className="mt-3 space-y-2">
                  {documentVersions.map((ver, idx) => (
                    <div
                      key={ver.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-mono font-bold text-slate-900">
                          v{ver.versionNumber}
                        </span>{" "}
                        {idx === documentVersions.length - 1 && (
                          <span className="mr-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                            Current
                          </span>
                        )}
                        <span className="font-medium text-slate-800">
                          {ver.pdfOriginalName}
                        </span>
                        <span className="ml-2 font-mono text-[11px] text-slate-500">
                          {ver.pdfSha256.slice(0, 10)}…
                        </span>
                        {ver.note && (
                          <span className="ml-2 text-slate-600">— {ver.note}</span>
                        )}
                      </div>
                      <a
                        href={`/api/pos/${po.id}/pdf?versionId=${encodeURIComponent(
                          ver.id
                        )}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-slate-700 underline hover:text-slate-900"
                      >
                        Open v{ver.versionNumber}
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Append-only Action History */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Clock className="h-4 w-4 text-slate-500" /> Action History (Append-Only Audit Trail)
              </h3>
              <div className="mt-4 space-y-3">
                {history.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-start justify-between gap-2 border-l-2 border-slate-300 pl-3 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900">{entry.action}</span>{" "}
                      by{" "}
                      <span className="font-mono font-semibold text-slate-700">
                        @{entry.actorUsername}
                      </span>
                      {entry.actorId === user.id && (
                        <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          You
                        </span>
                      )}{" "}
                      <span className="text-slate-500">
                        ({entry.fromStatus ? `${entry.fromStatus} → ` : ""}
                        {entry.toStatus})
                      </span>
                      {entry.remark && (
                        <p className="mt-0.5 text-slate-700">Remark: {entry.remark}</p>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-slate-500">
                      {new Date(entry.createdAt).toLocaleString("en-IN", {
                        dateStyle: "medium",
                        timeStyle: "medium",
                        timeZone: "Asia/Kolkata",
                      })}{" "}
                      IST
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="order-1 lg:order-2 lg:col-span-5">
            <PdfPreviewPanel
              previewUrl={previewUrl}
              filename={previewFilename}
              versions={stagedReplacement ? undefined : documentVersions}
              basePdfEndpoint={`/api/pos/${po.id}/pdf`}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
