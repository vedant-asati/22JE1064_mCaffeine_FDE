# FDE Review & Next-Step Execution Plan

- **Created:** 2026-11-28 17:40 IST
- **Context:** Base app (Core A + Core B + Part 1 L1/L2) is live at `https://mcaffeine-assignment.vercel.app` with 17/17 unit tests and 20/20 API adversarial checks passing.
- **Goal:** Address real user workflow friction, unmentioned FDE pain points, live browser verification, and final submission deliverables without adding bloat.

---

## 1. Pain-Point -> Solution Mapping (Mentioned & Unmentioned FDE Insights)

### A. Operations Executive (Creator — non-technical, high daily volume)
| Pain Point | Source | Current Gap | Planned Fix & Rationale |
|---|---|---|---|
| **Manually typing `sample_4` / garbled scans while alt-tabbing** | Mentioned + Unmentioned UX | On `/pos/new` review stage, there is no embedded PDF viewer; user must switch to Downloads/email to read the PDF while typing or checking `sample_2` mismatches. | Add a **collapsible side-by-side PDF preview** on `/pos/new` (via a short-lived authorized preview endpoint `/api/uploads/preview`) and `/pos/[id]` (via `/api/pos/[id]/pdf`), so Creators and Approvers can visually verify numbers right next to the form. |
| **Static duplicate lock bug after editing PO Number** | Unmentioned UX bug | In `PoEditorForm.tsx`, `duplicateError` stays locked even if the user edits `PO Number` to fix a parser misread. | Clear the client-side duplicate block as soon as `poNumber` changes from the initially flagged value (while server `POST /api/pos` & DB unique index still strictly enforce `409` on true duplicates), plus add a clear **"Discard / Upload different PDF"** action. |
| **Checking which line or sum caused a mismatch (`sample_2`)** | Mentioned + Unmentioned UX | `PoEditorForm` shows `Totals mismatch` but doesn't show the exact rupee difference or a clear row/column recalculation cue for non-technical staff. | Show the **exact variance** (e.g., `Diff: +₹18,000.00`) and replace the cryptic `=` row button with a clear tooltip/label (`Recalc`) + inline `qty × unit_price` preview on mismatched rows. Never auto-overwrite `Printed PO Total` silently so real PDF discrepancies remain visible until intentionally corrected. |
| **Optional OCR for garbled/scanned PDFs (`sample_4_garbled.pdf`)** | Optional Brief Item | `sample_4` currently falls back cleanly to manual entry. | Add an **explicit opt-in** `"Extract with Gemini OCR"` button shown *only* when the deterministic text layer is unreadable/garbled. Discloses third-party processing, sets `extractionMethod = "ocr_gemini"`, and runs all deterministic server math + duplicate checks on the AI output (never trusting raw LLM numbers blindly). |

### B. Finance Manager (Approver — accountable for payouts, fast triage)
| Pain Point | Source | Current Gap | Planned Fix & Rationale |
|---|---|---|---|
| **Landing directly on pending work** | Mentioned | Dashboard defaults to `All` tab even for `approver1` (who never creates POs). | Default `approver1` (Approver-only) to the **`Waiting for My Decision`** tab so pending POs appear immediately on login. |
| **Verifying PDF vs extracted numbers before payout** | Unmentioned | Approver has to open a separate browser tab to inspect the original PDF. | Embed the same **PDF Preview panel** on `/pos/[id]` right alongside the line items and Approve/Reject controls (including signature visibility for `sample_3`-style signed copies). |
| **Diagnosing Monday-morning Approve failures** | Mentioned (Interview scenario) | `403`/`409` rejections on `/approve`, `/reject`, `/submit` don't currently log structured warning details. | Log structured `warn` events (`requestId`, `poId`, `actorId`, `statusCode`, `reason`) on every rejected workflow action so Vercel Logs immediately answer "why did Approve fail?". |

### C. Leadership, Audit & Grader Experience
| Pain Point | Source | Current Gap | Planned Fix & Rationale |
|---|---|---|---|
| **Fresh live DB blocked by test PO numbers** | Unmentioned Ops / Grader trap | `verify-api.ts` left `PO-2026-001` in Neon, which will trigger a `409` duplicate error when the grader first uploads `sample_1_digital.pdf`. | Add `scripts/seed-demo.ts` (resets test POs and seeds 3 realistic non-conflicting POs: `PO-2026-101` Approved, `PO-2026-102` Submitted, `PO-2026-103` Rejected with attached PDFs in Neon storage), keeping `PO-2026-001`, `PO-2026-003`, and `PO-2026-005` completely free for sample PDF testing! |
| **Browser CORS on presigned S3 upload** | Unmentioned Infra risk | `verify-api.ts` tested S3 `PUT` from Node.js (which bypasses browser CORS); real Chrome `OPTIONS` preflight on `https://mcaffeine-assignment.vercel.app` hasn't been tested yet. | Verify `OPTIONS` preflight + live browser upload/review/submit/approve flow end-to-end on `https://mcaffeine-assignment.vercel.app`. |

---

## 2. Prioritized Execution Order (Target Completion well before 22:00 IST)

1. **Step 1 — FDE UX & Logging Polish (High ROI, zero bloat):**
   - Authorized `/api/uploads/preview` + inline collapsible PDF viewer on `/pos/new` and `/pos/[id]`.
   - Fix `duplicateError` lock when `poNumber` is edited + clear variance display in `PoEditorForm`.
   - Default `approver1` dashboard to `Waiting for My Decision`.
   - Add structured `warn` logs on non-2xx workflow decisions (`/submit`, `/approve`, `/reject`).
2. **Step 2 — Optional Gemini OCR Fallback (Conditional on your go-ahead):**
   - `POST /api/pos/ocr` (only called on explicit user click when text layer is unreadable; uses `GEMINI_API_KEY` server-side with `gemini-2.5-flash` / `gemini-3.1-flash-lite` structured JSON output, validated through `validatePoChecks` + `checkDuplicatePoNumber`, `extractionMethod = "ocr_gemini"`).
3. **Step 3 — Clean Demo Seed + Live Browser & Adversarial Verification:**
   - Run `seed-demo.ts` (3 realistic POs with real PDFs, leaving `PO-2026-001`/`003`/`005` free).
   - Verify CORS + live browser flow on `https://mcaffeine-assignment.vercel.app` + re-run `verify-api.ts` (with cleanup).
4. **Step 4 — Final Deliverables (Compulsory):**
   - ~2-page `README.md` (Admission no, full name, live URL, 4 logins, Part 1 status, local setup, Mermaid architecture + request journey, PDF readability & OCR explanation, `401/403/404` code map, libraries, known limitations).
   - Unedited AI session transcript export in `/ai-session/`.
   - Final git commits + push (verify zero secrets in git history).
