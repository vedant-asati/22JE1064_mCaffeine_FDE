"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Lock,
  XCircle,
} from "lucide-react";
import type { AuthUser } from "@/lib/auth";
import {
  formatIsoToDisplayDate,
  formatPaiseToInr,
  paiseToDecimalString,
  type PoCheckResult,
} from "@/lib/money-and-dates";
import { PdfPreviewPanel } from "./PdfPreviewPanel";
import { PoEditorForm, type EditableLineItem } from "./PoEditorForm";
import { StatusBadge } from "./StatusBadge";

interface PoDetailProps {
  user: AuthUser;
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

export function PoDetailClient({ user, detail }: PoDetailProps) {
  const router = useRouter();
  const { po, lineItems, history, checks } = detail;

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [approveRemark, setApproveRemark] = useState("");
  const [confirmDecision, setConfirmDecision] = useState<"APPROVE" | "REJECT" | null>(
    null
  );

  const isOwner = po.creatorId === user.id;
  const isCreator = user.roles.includes("CREATOR");
  const isApprover = user.roles.includes("APPROVER");

  const canCreatorEdit =
    isOwner && isCreator && (po.status === "DRAFT" || po.status === "REJECTED");
  const canApproverDecide =
    isApprover && !isOwner && po.status === "SUBMITTED";
  const isSelfSubmittedBlock =
    isApprover && isOwner && po.status === "SUBMITTED";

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
      const res = await fetch(`/api/pos/${po.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to update Purchase Order.");
        return;
      }
      setSavedNotice("Changes saved.");
      router.refresh();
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
      const patchRes = await fetch(`/api/pos/${po.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const patchData = await patchRes.json();
      if (!patchRes.ok) {
        setErrorMsg(patchData.error || "Failed to save changes.");
        return;
      }

      const subRes = await fetch(`/api/pos/${po.id}/submit`, {
        method: "POST",
      });
      const subData = await subRes.json();
      if (!subRes.ok) {
        setErrorMsg(subData.error || "Submit blocked due to validation errors.");
        return;
      }

      router.refresh();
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
    } finally {
      setBusy(false);
    }
  }

  async function handleReject() {
    if (!rejectReason.trim()) {
      setErrorMsg("Please enter a rejection reason before rejecting.");
      return;
    }
    setBusy(true);
    setErrorMsg("");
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
    } finally {
      setBusy(false);
    }
  }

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
                <span className="rounded bg-slate-200 px-2 py-0.5 font-mono text-xs text-slate-700">
                  {po.extractionMethod}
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
              <PoEditorForm
                initial={{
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
                }}
                submitLabel="Save Changes"
                submitAndSendLabel={
                  po.status === "REJECTED"
                    ? "Save & Resubmit for Approval"
                    : "Save & Submit for Approval"
                }
                busy={busy}
                serverError={errorMsg}
                onSaveDraft={handleSaveEdits}
                onSaveAndSubmit={handleSaveAndSubmit}
              />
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
                      Verify extracted totals and line items against the Original PDF preview before deciding.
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
                        <input
                          type="text"
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="e.g. Unit price does not match vendor quote"
                          className="mt-1.5 w-full rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm"
                        />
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
                                setErrorMsg(
                                  "Please enter a rejection reason before rejecting."
                                );
                                return;
                              }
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
              previewUrl={`/api/pos/${po.id}/pdf`}
              filename={po.pdfOriginalName}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
