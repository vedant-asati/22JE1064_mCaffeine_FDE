"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, ExternalLink, FileText } from "lucide-react";

export function PdfPreviewPanel({
  previewUrl,
  filename,
}: {
  previewUrl: string;
  filename: string;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm lg:sticky lg:top-6">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 shrink-0 text-slate-600" />
          <span className="truncate text-xs font-semibold text-slate-800">
            Original PDF ({filename})
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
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
            href={previewUrl}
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
          src={previewUrl}
          title={`PDF preview: ${filename}`}
          className="h-[440px] w-full rounded-b-xl bg-slate-100 lg:h-[78vh]"
        />
      </div>
    </div>
  );
}
