"use client";

import { useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Plus, Trash2 } from "lucide-react";
import {
  computeExpectedLineTotalPaise,
  formatExtractionMethod,
  formatIsoToDisplayDate,
  formatPaiseToInr,
  paiseToDecimalString,
  parseCurrencyToPaise,
  parsePoDateToIso,
  parseQuantityMilli,
  validatePoChecks,
} from "@/lib/money-and-dates";

export interface EditableLineItem {
  sku: string;
  description: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
}

export interface PoEditorInitialValues {
  poNumber: string;
  poDate: string; // YYYY-MM-DD
  vendorName: string;
  documentTotal: string;
  extractionMethod: string;
  lineItems: EditableLineItem[];
}

interface PoEditorFormProps {
  initial: PoEditorInitialValues;
  duplicateFileError?: string;
  duplicatePoError?: string;
  unreadableTitle?: string;
  unreadableNotice?: string;
  unreadableActions?: ReactNode;
  submitLabel: string;
  submitAndSendLabel?: string;
  canSubmitDirectly?: boolean;
  busy?: boolean;
  serverError?: string;
  onDiscardUpload?: () => void;
  onSaveDraft: (payload: {
    poNumber: string;
    poDate: string;
    vendorName: string;
    documentTotal: string;
    lineItems: EditableLineItem[];
  }) => Promise<void>;
  onSaveAndSubmit?: (payload: {
    poNumber: string;
    poDate: string;
    vendorName: string;
    documentTotal: string;
    lineItems: EditableLineItem[];
  }) => Promise<void>;
}

export function PoEditorForm({
  initial,
  duplicateFileError,
  duplicatePoError,
  unreadableTitle,
  unreadableNotice,
  unreadableActions,
  submitLabel,
  submitAndSendLabel = "Save & Submit for Approval",
  canSubmitDirectly = true,
  busy = false,
  serverError,
  onDiscardUpload,
  onSaveDraft,
  onSaveAndSubmit,
}: PoEditorFormProps) {
  const [poNumber, setPoNumber] = useState(initial.poNumber);
  const [poDate, setPoDate] = useState(parsePoDateToIso(initial.poDate) ?? "");
  const [vendorName, setVendorName] = useState(initial.vendorName);
  const [documentTotal, setDocumentTotal] = useState(initial.documentTotal);
  const [lineItems, setLineItems] = useState<EditableLineItem[]>(initial.lineItems);

  // If duplicatePoError was triggered by initial parsed PO number, clear it once user edits PO Number
  const activeDuplicatePoError =
    duplicatePoError &&
    poNumber.trim().toUpperCase() === initial.poNumber.trim().toUpperCase()
      ? duplicatePoError
      : undefined;

  const activeDuplicateError = duplicateFileError || activeDuplicatePoError;

  const liveChecks = useMemo(() => {
    const iso = parsePoDateToIso(poDate) ?? "";
    const docPaise = parseCurrencyToPaise(documentTotal);
    const parsedLines = lineItems.map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPricePaise: parseCurrencyToPaise(l.unitPrice) ?? -1,
      lineTotalPaise: parseCurrencyToPaise(l.lineTotal) ?? -1,
    }));

    return validatePoChecks({
      poNumber,
      poDateIso: iso,
      vendorName,
      documentTotalPaise: docPaise,
      lineItems: parsedLines,
    });
  }, [poNumber, poDate, vendorName, documentTotal, lineItems]);

  const docPaise = parseCurrencyToPaise(documentTotal);
  const variancePaise =
    docPaise !== null && liveChecks.totalsMatch === false
      ? docPaise - liveChecks.calculatedTotalPaise
      : null;

  const lineErrorMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const err of liveChecks.lineErrors) {
      map.set(err.index, err.message);
    }
    return map;
  }, [liveChecks.lineErrors]);

  function updateLine(index: number, patch: Partial<EditableLineItem>) {
    setLineItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    );
  }

  function addLine() {
    setLineItems((prev) => [
      ...prev,
      { sku: "", description: "", quantity: "1", unitPrice: "0.00", lineTotal: "0.00" },
    ]);
  }

  function removeLine(index: number) {
    setLineItems((prev) => prev.filter((_, idx) => idx !== index));
  }

  function recalcLineTotal(index: number) {
    const item = lineItems[index];
    const pricePaise = parseCurrencyToPaise(item.unitPrice);
    if (pricePaise === null || pricePaise <= 0) return;
    const expected = computeExpectedLineTotalPaise(item.quantity, pricePaise);
    if (expected !== null) {
      updateLine(index, { lineTotal: paiseToDecimalString(expected) });
    }
  }

  function buildPayload() {
    return {
      poNumber: poNumber.trim(),
      poDate: poDate.trim(),
      vendorName: vendorName.trim(),
      documentTotal: documentTotal.trim(),
      lineItems,
    };
  }

  const displayDate = parsePoDateToIso(poDate)
    ? formatIsoToDisplayDate(parsePoDateToIso(poDate))
    : "";

  return (
    <div className="space-y-5">
      {unreadableNotice && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div className="flex-1 space-y-2.5">
            <div>
              <p className="font-semibold">
                {unreadableTitle ?? "Automatic PDF reading unavailable"}
              </p>
              <p className="mt-0.5">{unreadableNotice}</p>
            </div>
            {unreadableActions && (
              <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                {unreadableActions}
              </div>
            )}
          </div>
        </div>
      )}

      {activeDuplicateError && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="font-semibold">Duplicate Purchase Order Blocked</p>
              <p className="mt-0.5">{activeDuplicateError}</p>
              {!duplicateFileError && (
                <p className="mt-1 text-xs text-rose-800">
                  If the parser misread the PO number, correct it below; otherwise discard this duplicate.
                </p>
              )}
            </div>
          </div>
          {onDiscardUpload && (
            <button
              type="button"
              onClick={onDiscardUpload}
              className="rounded-lg border border-rose-400 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
            >
              Discard &amp; Upload Another PDF
            </button>
          )}
        </div>
      )}

      {serverError && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm font-medium text-rose-800">
          {serverError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:grid-cols-2">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
            PO Number *
          </label>
          <input
            type="text"
            value={poNumber}
            onChange={(e) => setPoNumber(e.target.value)}
            placeholder="e.g. PO-2026-001"
            className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 ${
              liveChecks.fieldErrors.poNumber || activeDuplicatePoError
                ? "border-rose-400 bg-rose-50/40 focus:ring-rose-300"
                : "border-slate-300 focus:ring-slate-400"
            }`}
          />
          {liveChecks.fieldErrors.poNumber && (
            <p className="mt-1 text-xs text-rose-600">{liveChecks.fieldErrors.poNumber}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
            PO Date *{" "}
            {displayDate && (
              <span className="font-normal text-slate-500">
                (Display: {displayDate})
              </span>
            )}
          </label>
          <input
            type="date"
            value={poDate}
            onChange={(e) => setPoDate(e.target.value)}
            className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 ${
              liveChecks.fieldErrors.poDate
                ? "border-rose-400 bg-rose-50/40 focus:ring-rose-300"
                : "border-slate-300 focus:ring-slate-400"
            }`}
          />
          {liveChecks.fieldErrors.poDate && (
            <p className="mt-1 text-xs text-rose-600">{liveChecks.fieldErrors.poDate}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Vendor Name *
          </label>
          <input
            type="text"
            value={vendorName}
            onChange={(e) => setVendorName(e.target.value)}
            placeholder="e.g. ABC Industries"
            className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 ${
              liveChecks.fieldErrors.vendorName
                ? "border-rose-400 bg-rose-50/40 focus:ring-rose-300"
                : "border-slate-300 focus:ring-slate-400"
            }`}
          />
          {liveChecks.fieldErrors.vendorName && (
            <p className="mt-1 text-xs text-rose-600">{liveChecks.fieldErrors.vendorName}</p>
          )}
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Printed PO Total (₹) *
          </label>
          <input
            type="text"
            value={documentTotal}
            onChange={(e) => setDocumentTotal(e.target.value)}
            placeholder="e.g. 124500.00"
            className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 ${
              liveChecks.fieldErrors.documentTotal
                ? "border-rose-400 bg-rose-50/40 focus:ring-rose-300"
                : "border-slate-300 focus:ring-slate-400"
            }`}
          />
          {liveChecks.fieldErrors.documentTotal && (
            <p className="mt-1 text-xs text-rose-600">
              {liveChecks.fieldErrors.documentTotal}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600 sm:col-span-2">
          <div>
            Extraction method:{" "}
            <span className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-800">
              {formatExtractionMethod(initial.extractionMethod)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Calculated Line Sum:{" "}
              <strong>{formatPaiseToInr(liveChecks.calculatedTotalPaise)}</strong>
            </span>
            {liveChecks.totalsMatch === true && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-semibold text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" /> Totals match
              </span>
            )}
            {liveChecks.totalsMatch === false && (
              <span className="inline-flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 font-semibold text-rose-700">
                  <AlertTriangle className="h-3.5 w-3.5" /> Mismatch
                  {variancePaise !== null && (
                    <> ({variancePaise > 0 ? "+" : ""}{formatPaiseToInr(variancePaise)})</>
                  )}
                </span>
                {liveChecks.calculatedTotalPaise > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setDocumentTotal(
                        paiseToDecimalString(liveChecks.calculatedTotalPaise)
                      )
                    }
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Set total = line sum (
                    {formatPaiseToInr(liveChecks.calculatedTotalPaise)})
                  </button>
                )}
              </span>
            )}
            {liveChecks.totalsMatch === null && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800">
                <AlertTriangle className="h-3.5 w-3.5" /> Line items not checked
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Line items table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-800">
            Line Items ({lineItems.length})
          </h3>
          <button
            type="button"
            onClick={addLine}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" /> Add Line Item
          </button>
        </div>

        {lineItems.length === 0 ? (
          <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/50 p-4 text-center text-xs text-amber-800">
            No line items added yet — <strong>Line items not checked</strong>. Add line items above or click &quot;Add Line Item&quot;.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[660px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold uppercase text-slate-500">
                  <th className="pb-2 pr-2">SKU</th>
                  <th className="pb-2 pr-2">Description</th>
                  <th className="w-20 pb-2 pr-2">Qty</th>
                  <th className="w-28 pb-2 pr-2">Unit Price (₹)</th>
                  <th className="w-28 pb-2 pr-2">Line Total (₹)</th>
                  <th className="w-24 pb-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lineItems.map((item, idx) => {
                  const rowErr = lineErrorMap.get(idx);
                  const expectedPaise = computeExpectedLineTotalPaise(
                    item.quantity,
                    parseCurrencyToPaise(item.unitPrice) ?? -1
                  );
                  return (
                    <tr key={idx} className={rowErr ? "bg-rose-50/50" : ""}>
                      <td className="py-2 pr-2 align-top">
                        <input
                          type="text"
                          value={item.sku}
                          onChange={(e) => updateLine(idx, { sku: e.target.value })}
                          className="w-24 rounded border border-slate-300 px-2 py-1 text-xs"
                          placeholder="MC-001"
                        />
                      </td>
                      <td className="py-2 pr-2 align-top">
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) =>
                            updateLine(idx, { description: e.target.value })
                          }
                          className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                          placeholder="Item description"
                        />
                        {rowErr && (
                          <p className="mt-1 text-xs font-medium text-rose-600">
                            {rowErr}
                            {expectedPaise !== null && (
                              <span className="ml-1 text-slate-600">
                                (Click Recalc to set {paiseToDecimalString(expectedPaise)})
                              </span>
                            )}
                          </p>
                        )}
                      </td>
                      <td className="py-2 pr-2 align-top">
                        <input
                          type="text"
                          value={item.quantity}
                          onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                          className="w-20 rounded border border-slate-300 px-2 py-1 text-right text-xs"
                        />
                      </td>
                      <td className="py-2 pr-2 align-top">
                        <input
                          type="text"
                          value={item.unitPrice}
                          onChange={(e) =>
                            updateLine(idx, { unitPrice: e.target.value })
                          }
                          className="w-24 rounded border border-slate-300 px-2 py-1 text-right text-xs"
                        />
                      </td>
                      <td className="py-2 pr-2 align-top">
                        <input
                          type="text"
                          value={item.lineTotal}
                          onChange={(e) =>
                            updateLine(idx, { lineTotal: e.target.value })
                          }
                          className="w-24 rounded border border-slate-300 px-2 py-1 text-right text-xs"
                        />
                      </td>
                      <td className="py-2 text-right align-top">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => recalcLineTotal(idx)}
                            title="Recalculate line total = qty × unit price"
                            className="rounded border border-slate-200 px-1.5 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-100"
                          >
                            Recalc
                          </button>
                          <button
                            type="button"
                            onClick={() => removeLine(idx)}
                            title="Remove row"
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          disabled={busy || Boolean(activeDuplicateError)}
          onClick={() => onSaveDraft(buildPayload())}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Saving..." : submitLabel}
        </button>

        {canSubmitDirectly && onSaveAndSubmit && (
          <button
            type="button"
            disabled={busy || !liveChecks.validForSubmit || Boolean(activeDuplicateError)}
            onClick={() => onSaveAndSubmit(buildPayload())}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Working..." : submitAndSendLabel}
          </button>
        )}
      </div>
    </div>
  );
}
