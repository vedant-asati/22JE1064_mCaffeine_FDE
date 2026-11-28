# Finalized Implementation Plan & Master TODO Checklist

## Locked Design Decisions

1. **Superadmin / Org Governance for AI OCR:** Controlled at the deployment/org level via `AI_OCR_ENABLED` (`true` by default when `GEMINI_API_KEY` is set unless set to `false`), plus `ADMIN` role enforcement (`403` for `CREATOR` and `APPROVER` on `PATCH /api/settings/ocr`). Keeps both Ops (`creator1`) and Finance (`approver1`) UIs clean and aligned with real-world org boundaries.
2. **Replacement PDF Form Behavior:** Uploading a replacement PDF on a `DRAFT`/`REJECTED` PO runs the 3-tier extractor and updates the PDF preview immediately, showing a 1-click **`Apply extracted fields to form`** button so manual edits are never wiped silently.
3. **SHA-256 Scope on Replacement:** Uniqueness checks `purchase_orders.pdf_sha256` (active POs, excluding `currentPoId`), so swapping out a mistakenly attached file frees it for its intended PO.
4. **Version History Visibility:** All authorized viewers (`Creator` + `Approver` on non-drafts) see the full append-only version list (`v1`, `v2`, ...) with the latest marked `Current` and selected by default in the preview panel.

---

## Master TODO Checklist

- [ ] **1. Repo Remote Sync:** Update local `git remote origin` to `https://github.com/vedant-asati/22JE1064_mCaffeine_FDE.git` and update links in `README.md`.
- [ ] **2. Schema & Governance (`app_settings` & `po_document_versions`):**
  - Update `USER_ROLES` (`CREATOR`, `APPROVER`, `ADMIN`) and `EXTRACTION_METHODS` (`text_layer`, `manual`, `ocr_tesseract`, `ocr_gemini`) in `src/db/schema.ts`.
  - Add `appSettings` and `poDocumentVersions` tables in `src/db/schema.ts`.
  - Add `GET /api/settings/ocr` (returns `{ aiOcrEnabled, geminiConfigured }` for authenticated users) and `PATCH /api/settings/ocr` (`ADMIN`-only `403` guard).
- [ ] **3. Tier-2 Private Local Browser OCR (`ocr_tesseract`):**
  - Export `parsePositionedTextItems(pages)` from `src/lib/pdf-parser.ts`.
  - Install `tesseract.js` + `pdfjs-dist` and create client-only `src/lib/browser-ocr.ts` (offscreen `<canvas>` grayscale contrast boost + Web Worker `tesseract.js`).
  - Add `POST /api/pos/parse-ocr-items`.
- [ ] **4. Tier-3 Superadmin-Gated Gemini AI Fallback (`ocr_gemini`):**
  - Create `src/lib/gemini-ocr.ts` calling `gemini-3.5-flash-lite` (`GEMINI_OCR_MODEL` override) with `inlineData` (`application/pdf`) + `responseSchema`, forbidding arithmetic auto-correction, and validating output through `validatePoChecks`.
  - Add `POST /api/pos/ocr-ai` (`401`, `CREATOR` `403`, path prefix `403`, effective `aiOcrEnabled === true` `403` guard, `%PDF-` + `<=5MB`, duplicate checks).
- [ ] **5. User-First UX + PDF Replacement & Version History:**
  - `po-service.ts`, `POST /api/pos`, `PATCH /api/pos/[id]`, `GET /api/pos/[id]/pdf`: Record `v1` on create; allow replacing PDF on `DRAFT`/`REJECTED` POs while keeping `pdfSha256` unique across other active POs; insert `v(N+1)` into `po_document_versions` + audit remark; support `?versionId=<uuid>` on PDF viewing.
  - `NewPoClient.tsx`: Drag-and-drop upload, auto-escalation to Tier-2 local `tesseract.js` on unreadable PDFs, `Retry with AI OCR (Gemini)` button when enabled, and prominent `Discard & Upload Another PDF` button on duplicates.
  - `PoEditorForm.tsx`: 1-click `Set total = line sum (₹...)` helper button on total mismatches.
  - `PoDetailClient.tsx` & `PdfPreviewPanel.tsx`: Inline `"Replace PDF"` upload + 1-click **`Apply extracted fields to form`** banner on `DRAFT`/`REJECTED`, version selector (`v1`, `v2 (Current)`) in PDF Preview, clear locked-status explanation on `SUBMITTED`/`APPROVED`, and line-item verification count.
  - `DashboardClient.tsx`: Quick search (`PO #, vendor, creator`) and inline rejection reason preview on `REJECTED` rows.
- [ ] **6. Tests, DB Push & Live Verification:**
  - Add Vitest tests for `/api/health` `503`, `parsePositionedTextItems` with simulated Tesseract boxes, and `gemini-ocr` normalization/mismatch preservation.
  - Run `npm run db:push`, `npx tsc --noEmit`, `npm test`, `npm run build`, and push to `22JE1064_mCaffeine_FDE`.
  - Update `scripts/verify-api.ts` for `/api/settings/ocr` (`403` non-admin), `POST /api/pos/ocr-ai`, PDF replacement + version history, and `POST /api/pos/parse-ocr-items`.
  - Run live `verify-api.ts` + Chrome walkthrough on `https://mcaffeine-assignment.vercel.app`, then reset clean demo DB (`npm run db:demo`).
- [ ] **7. Final Deliverables:**
  - Update `.env.example` and `README.md` (with `22JE1064_mCaffeine_FDE`, demo password, 3-tier OCR architecture & failure modes).
  - Export unedited session transcript to `ai-session/session_transcript.md` and commit/push.
