"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  LogOut,
  Search,
  ShieldCheck,
} from "lucide-react";
import type { AuthUser } from "@/lib/auth";
import {
  formatExtractionMethod,
  formatIsoToDisplayDate,
  formatPaiseToInr,
} from "@/lib/money-and-dates";
import { StatusBadge } from "./StatusBadge";

export interface PoListItem {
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
  updatedAt: string | Date;
}

export function DashboardClient({
  user,
  initialOrders,
}: {
  user: AuthUser;
  initialOrders: PoListItem[];
}) {
  const router = useRouter();
  const isCreator = user.roles.includes("CREATOR");
  const isApprover = user.roles.includes("APPROVER");
  const [filter, setFilter] = useState<string>(
    isApprover && !isCreator ? "PENDING_APPROVAL" : "ALL"
  );
  const [query, setQuery] = useState("");

  const pendingApprovalCount = initialOrders.filter(
    (p) => p.status === "SUBMITTED" && p.creatorId !== user.id
  ).length;
  const draftCount = initialOrders.filter((p) => p.status === "DRAFT").length;
  const submittedCount = initialOrders.filter((p) => p.status === "SUBMITTED").length;
  const approvedCount = initialOrders.filter((p) => p.status === "APPROVED").length;
  const rejectedCount = initialOrders.filter((p) => p.status === "REJECTED").length;

  const q = query.trim().toLowerCase();
  const filtered = initialOrders.filter((po) => {
    const matchesTab =
      filter === "ALL"
        ? true
        : filter === "PENDING_APPROVAL"
        ? po.status === "SUBMITTED" && po.creatorId !== user.id
        : po.status === filter;

    if (!matchesTab) return false;
    if (!q) return true;

    return (
      po.poNumber.toLowerCase().includes(q) ||
      po.vendorName.toLowerCase().includes(q) ||
      po.creatorUsername.toLowerCase().includes(q) ||
      po.creatorDisplayName.toLowerCase().includes(q) ||
      po.pdfOriginalName.toLowerCase().includes(q)
    );
  });

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              PEP Brands · Purchase Order Portal
            </h1>
            <p className="text-xs text-slate-500">
              mCaffeine &amp; HYPHEN Internal Procurement Workflow
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-sm font-semibold text-slate-800">
                {user.displayName}{" "}
                <span className="font-mono text-xs text-slate-500">
                  (@{user.username})
                </span>
              </div>
              <div className="mt-0.5 flex justify-end gap-1.5">
                {user.roles.map((r) => (
                  <span
                    key={r}
                    className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-700"
                  >
                    <ShieldCheck className="h-3 w-3" /> {r}
                  </span>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-6 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            {[
              { id: "ALL", label: `All (${initialOrders.length})` },
              ...(isApprover
                ? [
                    {
                      id: "PENDING_APPROVAL",
                      label: `Waiting for My Decision (${pendingApprovalCount})`,
                    },
                  ]
                : []),
              ...(isCreator ? [{ id: "DRAFT", label: `Drafts (${draftCount})` }] : []),
              { id: "SUBMITTED", label: `Submitted (${submittedCount})` },
              { id: "APPROVED", label: `Approved (${approvedCount})` },
              { id: "REJECTED", label: `Rejected (${rejectedCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  filter === tab.id
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search PO #, vendor, creator..."
                className="w-56 rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-400"
              />
            </div>

            {isCreator && (
              <Link
                href="/pos/new"
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
              >
                <FilePlus2 className="h-4 w-4" /> Upload &amp; Create PO
              </Link>
            )}
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No Purchase Orders match this view.
              {isCreator && !q && " Click “Upload & Create PO” to ingest a PO PDF."}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-3">PO Number</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Vendor</th>
                    <th className="px-4 py-3 text-right">PO Total</th>
                    <th className="px-4 py-3">Math Check</th>
                    <th className="px-4 py-3">Method</th>
                    <th className="px-4 py-3">Creator</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((po) => (
                    <tr key={po.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                        {po.poNumber}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {formatIsoToDisplayDate(po.poDate)}
                      </td>
                      <td className="px-4 py-3 text-slate-800">
                        <div>{po.vendorName}</div>
                        {po.status === "REJECTED" && po.rejectionReason && (
                          <div
                            title={po.rejectionReason}
                            className="mt-0.5 max-w-xs truncate text-[11px] font-medium text-rose-700"
                          >
                            Reason: {po.rejectionReason}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900">
                        {formatPaiseToInr(po.documentTotalPaise)}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {po.totalsMatch === true && (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Match
                          </span>
                        )}
                        {po.totalsMatch === false && (
                          <span className="inline-flex items-center gap-1 font-medium text-rose-700">
                            <AlertTriangle className="h-3.5 w-3.5" /> Mismatch
                          </span>
                        )}
                        {po.totalsMatch === null && (
                          <span className="font-medium text-amber-700">
                            Not checked
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium text-slate-600">
                        {formatExtractionMethod(po.extractionMethod)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        @{po.creatorUsername}
                        {po.creatorId === user.id && (
                          <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                            You
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={po.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          href={`/pos/${po.id}`}
                          className="rounded-md border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          Open
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
