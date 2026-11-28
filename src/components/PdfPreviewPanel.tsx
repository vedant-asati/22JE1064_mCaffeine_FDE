"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, FileText } from "lucide-react";

export interface PdfVersionOption {
  id: string;
  versionNumber: number;
  pdfOriginalName: string;
  note: string | null;
}

export function PdfPreviewPanel({
  previewUrl,
  filename,
  versions,
  basePdfEndpoint,
}: {
  previewUrl: string;
  filename: string;
  versions?: PdfVersionOption[];
  basePdfEndpoint?: string;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string>("latest");

  const activeVersion =
    selectedVersionId !== "latest" && versions
      ? versions.find((v) => v.id === selectedVersionId)
      : undefined;

  const activeUrl =
    activeVersion && basePdfEndpoint
      ? `${basePdfEndpoint}?versionId=${encodeURIComponent(activeVersion.id)}`
      : previewUrl;

  const activeFilename = activeVersion
    ? activeVersion.pdfOriginalName
    : filename;

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 shrink-0 text-slate-600" />
          <span className="truncate text-xs font-semibold text-slate-800">
            PDF ({activeFilename})
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {versions && versions.length > 1 && (
            <select
              value={selectedVersionId}
              onChange={(e) => setSelectedVersionId(e.target.value)}
              aria-label="Select PDF version"
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
            >
              <option value="latest">
                v{versions[versions.length - 1].versionNumber} (Current)
              </option>
              {[...versions]
                .slice(0, -1)
                .reverse()
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    v{v.versionNumber} ({v.pdfOriginalName})
                  </option>
                ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 lg:hidden"
          >
            {mobileOpen ? (
              <>
                Hide <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Preview <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
          <a
            href={activeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Open <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      <div className={`${mobileOpen ? "block" : "hidden"} lg:block`}>
        <iframe
          key={activeUrl}
          src={activeUrl}
          title={`PDF preview: ${activeFilename}`}
          className="h-[440px] w-full rounded-b-xl bg-slate-100 lg:h-[78vh]"
        />
      </div>
    </div>
  );
}
