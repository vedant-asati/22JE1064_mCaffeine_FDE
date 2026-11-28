# PEP Brands — Purchase Order Portal

- **Name:** Vedant Asati
- **Admission Number:** `22JE1064`
- **Live URL:** https://mcaffeine-assignment.vercel.app
- **Repository:** https://github.com/vedant-asati/22JE1064_mCaffeine_FDE
- **Video Demo (2m 22s E2E Walkthrough):** [`docs/demo_walkthrough.mp4`](./docs/demo_walkthrough.mp4) ([Watch on GitHub](https://github.com/vedant-asati/22JE1064_mCaffeine_FDE/blob/main/docs/demo_walkthrough.mp4))
- **AI Session Transcript:** [`ai-session/session_transcript.md`](./ai-session/session_transcript.md) *(built with Google Antigravity agentic coding; no inline Copilot autocomplete used)*

---

## Test Logins

All four test accounts are seeded in PostgreSQL with `bcryptjs` password hashes. On the `/login` page, clicking any of the four quick-fill cards auto-fills **both the username and password** (loaded from `SEED_USER_PASSWORD` at runtime) for fast evaluation:

| Username | Email | Role(s) | Purpose |
|---|---|---|---|
| `creator1` | `creator1@pepbrands.in` | `CREATOR` | Upload, edit, replace PDFs, and submit own POs |
| `creator2` | `creator2@pepbrands.in` | `CREATOR` | Verify creators cannot view/open/edit each other's POs (`404`) |
| `approver1` | `approver1@pepbrands.in` | `APPROVER` | Review submitted POs across creators and approve/reject |
| `lead1` | `lead1@pepbrands.in` | `CREATOR`, `APPROVER` | Verify nobody can approve/reject their own PO (`403`) |

---

## Implemented Scope (Core A, Core B, Part 1 & Optional OCR)

- **Core A (Compulsory):** Login via username or email + password (`bcryptjs` + HS256 JWT in `HttpOnly` cookie and `Authorization: Bearer`), server-enforced RBAC & ownership rules (`401`/`403`/`404`/`409`/`400`), `DRAFT → SUBMITTED → APPROVED | REJECTED → SUBMITTED` state machine, atomic conditional `UPDATE` on approve/reject, two-step confirmation UI, and append-only `po_action_history` + `po_document_versions`.
- **Core B (Compulsory):** Hosted on **Vercel** + **Neon Serverless PostgreSQL** + **Neon S3-Compatible Private Object Storage** (`uploads` bucket) with 60s presigned inline viewing/download links, `/health` (and `/api/health`) DB readiness endpoint (`200`/`503`), structured JSON server logs without client stack traces, and `.env` / `.env.example`.
- **Part 1 — L1 & L2 + Optional OCR Challenge:**
  - **L1 & L2 (Digital PDFs):** Upload PDF (max 5 MB, drag-and-drop), extract header (`po_number`, `po_date` stored ISO `YYYY-MM-DD`, shown `DD-MM-YYYY`, `vendor_name`, `document_total`) and line items (`sku`, `description`, `quantity`, `unit_price`, `line_total`) into an editable table with side-by-side responsive PDF preview. Handles wrapped descriptions (`MC-027`), multi-page tables, boxed headers, and Indian/standard currency (`₹`, `Rs.`, `INR`) stored as `BIGINT` paise.
  - **Tier-2 & Tier-3 OCR (Scans & `sample_4_garbled.pdf`):** Unreadable/scanned PDFs default safely to clean manual entry (never silently filling forms with noisy text), with one-click opt-in **Run Local OCR (In-browser)** via `tesseract.js` (`ocr_tesseract`) and Superadmin-controlled `gemini-3.5-flash-lite` fallback (`ocr_gemini`)—all outputs still run through every server check.
  - **PDF Replacement & Version History:** Creators editing a `DRAFT` or `REJECTED` PO can replace the attached PDF (staging extracted fields for 1-click apply without silently overwriting manual edits), preserving append-only `v1`, `v2`, ... history.
- **Demo & Pre-Loaded Evaluator Samples:**
  - `npm run db:demo` resets and seeds 3 non-conflicting demo POs (`PO-2026-101` Approved, `PO-2026-102` Submitted, `PO-2026-103` Rejected) with matching PDFs, leaving `PO-2026-001`, `PO-2026-003`, `PO-2026-005`, and `PO-2026-014..016` free for testing.
  - Both `/pos/new` and the **Replace PDF** card on `DRAFT`/`REJECTED` POs include 1-click **Pre-Loaded Test PDFs** (clearly labeled by scenario—Valid, Mismatch, Duplicate, Garbled/Scan OCR, Extra Sandbox, and Corrected Replacement—with zero manual downloading required).
  - Raw fixtures also live in grouped folders under `samples/`:
    - `samples/01_valid_digital/` (`sample_6_messy_formats.pdf`, `sample_7_boxed_digital.pdf`, `sample_8_multipage.pdf`, `sample_10_decimal_qty.pdf`, `sample_11_large_po.pdf`, `sample_14_sandbox_digital.pdf`, `sample_15_sandbox_digital.pdf`)
    - `samples/02_math_errors/` (`sample_5_line_mismatch.pdf`, `sample_12_po_total_mismatch.pdf`, `sample_16_sandbox_mismatch.pdf`)
    - `samples/03_unreadable_scans/` (`sample_9_scanned_image.pdf`, `sample_13_tilted_faint_scan.pdf`)
    - `samples/04_demo_seed/` (`demo_101_approved.pdf`, `demo_102_submitted.pdf`, `demo_103_rejected.pdf`)
    - `samples/05_corrected_replacements/` (`demo_103_corrected.pdf`, `sample_2_corrected.pdf`, `sample_5_corrected.pdf`, `sample_12_corrected.pdf` — corrected replacement PDFs matching rejected/mismatched POs)

---

## How to Run Locally

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (fill Neon Postgres + Neon S3 + JWT secrets)
cp .env.example .env

# 3. Push schema, seed the 4 users, configure S3 CORS, and seed 3 demo POs
npm run db:push
npm run db:seed
npm run storage:cors
npm run db:demo

# 4. Run unit & PDF fixture tests (32 tests) and start dev server
npm test
npm run dev
```

To run the end-to-end adversarial API verification suite against local or production:

```bash
BASE_URL=http://localhost:3000 npx tsx --env-file=.env scripts/verify-api.ts
```

---

## Architecture & Request Journey

```mermaid
sequenceDiagram
    autonumber
    actor B as Browser UI
    participant API as Next.js API (Vercel)
    participant S3 as Neon Private S3
    participant DB as Neon PostgreSQL

    B->>API: POST /api/uploads/sign
    API-->>B: Presigned S3 PUT URL
    B->>S3: Direct PUT PDF (<= 5 MB)
    B->>API: POST /api/pos/parse
    API->>S3: Fetch & verify %PDF + SHA-256
    API->>DB: Check SHA-256 & PO# uniqueness
    API-->>B: unpdf extraction + math checks
    opt Unreadable scan (explicit opt-in)
        B->>API: Local Tesseract boxes or Gemini AI OCR
        API-->>B: Normalized lines + math checks
    end
    B->>API: Review & POST /api/pos (or submit)
    API->>DB: Atomic tx (PO + lines + v1 + history)
```

**Upload Request Journey (`Click Upload -> Response`):**
1. Browser validates `.pdf` and `<= 5 MB`, then calls `POST /api/uploads/sign`.
2. Next.js API verifies JWT (`401`) and `CREATOR` role (`403`), generates `pos/<userId>/<uuid>.pdf`, and returns a short-lived SigV4 presigned `PUT` URL for Neon's private S3 bucket (bypassing Vercel Hobby's 4.5 MB body limit).
3. Browser `PUT`s the PDF directly to Neon Object Storage.
4. Browser calls `POST /api/pos/parse`; server verifies path ownership, downloads bytes, validates `%PDF-` magic header and size, computes `pdf_sha256`, checks both `pdf_sha256` and `UPPER(TRIM(po_number))` uniqueness in Postgres, and runs `unpdf` coordinate extraction + arithmetic checks.
5. If unreadable/garbled, the UI informs the creator clearly and defaults to clean manual entry—with explicit one-click **Run Local OCR (In-browser)** (`POST /api/pos/parse-ocr-items`) or, if enabled (`AI_OCR_ENABLED`), **Retry with AI OCR (Gemini)** (`POST /api/pos/ocr-ai`).
6. On **Save as Draft / Submit**, `POST /api/pos` and `POST /api/pos/[id]/submit` re-verify `pdf_sha256` and all checks server-side regardless of client payload, and record `v1` in `po_document_versions`.

---

## Readable vs. Unreadable PDFs & 3-Tier OCR Design

- **Readability Detection (`assessTextReadability` in `src/lib/pdf-parser.ts`):**
  1. Extracts `(x, y)` positioned text items via `unpdf` (`pdfjs-dist` serverless build).
  2. Rejects PDFs with `< 40` non-whitespace characters (catches image-only scans like `sample_9_scanned_image.pdf` and `sample_13_tilted_faint_scan.pdf`).
  3. Checks clean printable ASCII + `₹` ratio (`>= 0.85`) and alphanumeric ratio (`>= 0.45`) to catch garbled/mojibake text layers (`sample_4_garbled.pdf`).
  4. Requires `>= 2` recognizable PO vocabulary keywords (`po`, `order`, `date`, `vendor`, `supplier`, `qty`, `total`, `amount`, `sku`, `description`).
- **3-Tier OCR Pipeline & Failure Modes:**
  - **Tier 1 (`text_layer`):** Deterministic `unpdf` parser runs first—zero external calls, zero hallucination.
  - **Tier 2 (`ocr_tesseract`):** Browser Web Worker renders pages at 2.5× with grayscale contrast stretching and runs `tesseract.js` locally (zero 3rd-party data leakage), feeding word boxes into `parsePositionedTextItems`. **Where it fails:** Shaded/bordered table grids (on `sample_4_garbled.pdf`, Tesseract misreads `Qty 600` as `0` and drops `450`, which our server math checks immediately highlight in red!).
  - **Tier 3 (`ocr_gemini`, Superadmin-gated):** Controlled at org/deployment level via `AI_OCR_ENABLED` + `ADMIN` guard on `PATCH /api/settings/ocr` (`403` for Creators and Approvers). Calls `gemini-3.5-flash-lite` with strict JSON `responseSchema`, explicitly forbidding arithmetic auto-correction, and re-runs `validatePoChecks` + duplicate checks on every field. **Where it fails:** Free-tier rate limits (`429`), potential LLM number confusion on extreme blur, and third-party exposure on non-enterprise tiers (mitigated by the Superadmin kill switch).

---

## 401 / 403 / 404 Choices & Permission Map

- **`401 Unauthorized`:** Returned when no valid JWT cookie or `Authorization: Bearer` header is present, or user no longer exists (`src/lib/auth.ts` -> `getAuthenticatedUser`).
- **`404 Not Found` (Own-Data Isolation):** Chosen over `403` when a Creator requests another creator's PO ID (`GET /api/pos/[id]`, `PATCH`, `POST .../submit`, `GET .../pdf`) or an Approver requests another creator's unsubmitted `DRAFT`, preventing PO ID enumeration (`src/lib/po-service.ts`).
- **`403 Forbidden`:** Returned when an authenticated user lacks the required role (`CREATOR`, `APPROVER`, or `ADMIN` on `PATCH /api/settings/ocr`), when an Approver attempts to approve/reject a PO they created (`lead1` self-approval guard in `decidePurchaseOrderForUser`), or when AI OCR is disabled by Superadmin (`POST /api/pos/ocr-ai`).
- **`409 Conflict`:** Returned on invalid state transitions (editing `SUBMITTED`/`APPROVED`, approving `DRAFT`, concurrent double-approve caught by atomic `UPDATE ... WHERE id = $1 AND status = 'SUBMITTED' AND creator_id <> $2`), duplicate `po_number` (`purchase_orders_po_number_norm_uidx`), or duplicate PDF bytes (`purchase_orders_pdf_sha256_uidx`) without leaking owner or contents.

---

## Key Decisions, Libraries & Messiness Handled

- **Starter Template:** None (built from scratch with Next.js 16 App Router, TypeScript, Tailwind CSS v4).
- **Libraries:** `drizzle-orm` + `pg`, `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (`forcePathStyle: true` for Neon S3), `unpdf`, `tesseract.js` + `pdfjs-dist` (client-only dynamic import), `bcryptjs`, `jose`, `zod`, `lucide-react`, `vitest`, `pdf-lib` (dev fixture generator).
- **Money & Date Integrity:** Money stored strictly as `BIGINT` paise and validated via `BigInt` math (`±₹1` tolerance); dates stored ISO `YYYY-MM-DD` and rendered `DD-MM-YYYY`.
- **Messiness Handled:** Date formats (`15-11-2026`, `15/11/2026`, `15.11.2026`, `15 Nov 2026`), label variants (`PO Number`, `P.O. #`, `Order No.`, `Purchase Order No.`, `Supplier`/`Vendor`, `Grand Total`), Indian/standard currency (`₹`, `Rs.`, `INR`), multi-line wrapped descriptions (`MC-027`), multi-page tables, decimal quantities, PDF replacement with version tracking, and dual duplicate detection (`po_number` + `pdf_sha256`).

---

## Known Limitations & Next Steps

- **Limitations:** Handwritten or heavily skewed multi-page scans rely on Tier-3 Gemini OCR (or manual entry if Superadmin disables external AI); horizontal/rotated tables or tax/freight sub-rows beyond `Qty × Unit Price = Amount` are not parsed automatically; abandoned S3 uploads never saved as `DRAFT` lack an automated TTL cleanup job.
- **Next Steps:** Replace browser `tesseract.js` with a self-hosted Python `RapidOCR`/`PaddleOCR` service inside a VPC for table-grade private OCR, add an S3 lifecycle cleanup policy for orphaned uploads, and add Playwright E2E CI tests.

---

## Live Portal Demo & Screenshots

> **Full End-to-End Video Demo (`02:22`):** [`docs/demo_walkthrough.mp4`](./docs/demo_walkthrough.mp4) ([GitHub link](https://github.com/vedant-asati/22JE1064_mCaffeine_FDE/blob/main/docs/demo_walkthrough.mp4)) — demonstrates 1-click quick-fill login, Rejected PO PDF replacement (`v1` → `v2`) & approval lock, Local Browser OCR + Gemini AI OCR fallback on garbled/scanned POs, and SHA-256 duplicate prevention.

<table>
  <tr>
    <td width="50%">
      <strong>1. 1-Click Role Quick-Fill Login</strong><br/>
      <img src="./docs/screenshots/01_login_quickfill.png" alt="1-Click Role Quick-Fill Login" />
    </td>
    <td width="50%">
      <strong>2. Drag &amp; Drop + Pre-Loaded Sample POs</strong><br/>
      <img src="./docs/screenshots/02_upload_sample_picker.png" alt="Pre-Loaded Sample POs" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>3. Local Browser OCR (Tilted Scan)</strong><br/>
      <img src="./docs/screenshots/03_local_ocr_tilted_scan.png" alt="Local Browser OCR on Tilted Scan" />
    </td>
    <td width="50%">
      <strong>4. Gemini AI OCR Fallback (Shaded Garbled Table)</strong><br/>
      <img src="./docs/screenshots/04_gemini_ai_ocr.png" alt="Gemini AI OCR Fallback" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>5. Rejected PO PDF Replacement &amp; Staging</strong><br/>
      <img src="./docs/screenshots/05_replace_rejected_pdf.png" alt="Rejected PO PDF Replacement" />
    </td>
    <td width="50%">
      <strong>6. PDF Version History (v1/v2) &amp; Audit Trail</strong><br/>
      <img src="./docs/screenshots/06_version_history_audit.png" alt="PDF Version History and Audit Trail" />
    </td>
  </tr>
</table>
