# PEP Brands — Purchase Order Portal

- **Name:** Vedant Asati
- **Admission Number:** `22JE1064`
- **Live URL:** https://mcaffeine-assignment.vercel.app
- **Repository:** https://github.com/vedant-asati/mcaffeine-assignment

---

## Test Logins

All four test accounts are seeded in PostgreSQL with `bcryptjs` password hashes:

| Username | Email | Role(s) | Purpose |
|---|---|---|---|
| `creator1` | `creator1@pepbrands.in` | `CREATOR` | Upload, edit, and submit own POs |
| `creator2` | `creator2@pepbrands.in` | `CREATOR` | Verify creators cannot view/open/edit each other's POs (`404`) |
| `approver1` | `approver1@pepbrands.in` | `APPROVER` | Review submitted POs across creators and approve/reject |
| `lead1` | `lead1@pepbrands.in` | `CREATOR`, `APPROVER` | Verify nobody can approve/reject their own PO (`403`) |

> **Demo Password:** Set via `SEED_USER_PASSWORD` in `.env` / Vercel Environment Variables (shared in the assignment submission note; not committed to git).

---

## Implemented Scope (Core A, Core B, Part 1)

- **Core A (Compulsory):** Login via username or email + password (`bcryptjs` + HS256 JWT in `HttpOnly` cookie and `Authorization: Bearer`), server-enforced RBAC & ownership rules (`401`/`403`/`404`/`409`/`400`), `DRAFT → SUBMITTED → APPROVED | REJECTED → SUBMITTED` state machine, atomic conditional `UPDATE` on approve/reject, and append-only `po_action_history`.
- **Core B (Compulsory):** Hosted on **Vercel** + **Neon Serverless PostgreSQL** + **Neon S3-Compatible Private Object Storage** (`uploads` bucket) with 60s presigned inline viewing/download links, `/api/health` DB readiness endpoint (`200`/`503`), structured JSON server logs without client stack traces, and `.env` / `.env.example`.
- **Part 1 — L1 & L2 (Digital PDFs):**
  - **L1:** Upload PDF (max 5 MB), extract `po_number`, `po_date` (stored ISO `YYYY-MM-DD`, shown `DD-MM-YYYY`), `vendor_name`, `document_total`, `extraction_method` (`text_layer` or `manual`), editable review form, and server checks.
  - **L2:** Coordinate-aware extraction of line items (`sku`, `description`, `quantity`, `unit_price`, `line_total`) into an editable table, including multi-line wrapped descriptions (`MC-027`), multi-page tables, boxed headers, and Indian/standard currency parsing (`₹`, `Rs.`, `INR`) stored as `BIGINT` paise.
- **Demo & Sample Data:**
  - `npm run db:demo` seeds 3 non-conflicting demo POs (`PO-2026-101` Approved, `PO-2026-102` Submitted, `PO-2026-103` Rejected) with matching vector PDFs, leaving `PO-2026-001`, `PO-2026-003`, and `PO-2026-005` free so all four official sample PDFs can be uploaded directly.
  - Extended synthetic test fixtures live in grouped folders under `samples/`:
    - `samples/01_valid_digital/` (`sample_6_messy_formats.pdf`, `sample_7_boxed_digital.pdf`, `sample_8_multipage.pdf`, `sample_10_decimal_qty.pdf`, `sample_11_large_po.pdf`)
    - `samples/02_math_errors/` (`sample_5_line_mismatch.pdf`, `sample_12_po_total_mismatch.pdf`)
    - `samples/03_unreadable_scans/` (`sample_9_scanned_image.pdf`, `sample_13_tilted_faint_scan.pdf`)
    - `samples/04_demo_seed/` (`demo_101_approved.pdf`, `demo_102_submitted.pdf`, `demo_103_rejected.pdf`)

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

# 4. Run unit & PDF fixture tests (25 tests) and start dev server
npm test
npm run dev
```

To run the 21-step end-to-end adversarial API verification suite against local or production:

```bash
BASE_URL=http://localhost:3000 npx tsx --env-file=.env scripts/verify-api.ts
```

---

## Architecture & Request Journey

```mermaid
flowchart LR
    B[Browser UI] -->|1. POST /api/uploads/sign| API[Next.js API on Vercel]
    API -->|2. Presigned S3 PUT URL| B
    B -->|3. Direct PUT PDF <=5MB| S3[(Neon Private Object Storage)]
    B -->|4. POST /api/pos/parse| API
    API -->|5. Download & verify %PDF + SHA-256| S3
    API -->|6. unpdf coordinate parse + checks| DB[(Neon PostgreSQL)]
    API -->|7. Extracted JSON + check flags| B
    B -->|8. Review & POST /api/pos| API
    API -->|9. Atomic tx: PO + lines + history| DB
```

**Upload Request Journey (`Click Upload -> Response`):**
1. Browser validates `.pdf` and `<= 5 MB`, then calls `POST /api/uploads/sign`.
2. Next.js API verifies JWT (`401`) and `CREATOR` role (`403`), generates a user-scoped key `pos/<userId>/<uuid>.pdf`, and returns a short-lived SigV4 presigned `PUT` URL for Neon's private S3 bucket (bypassing Vercel Hobby's 4.5 MB serverless body limit).
3. Browser `PUT`s the PDF directly to Neon Object Storage.
4. Browser calls `POST /api/pos/parse`; the server verifies path ownership, downloads the bytes, validates `%PDF-` magic header and size, computes `pdf_sha256`, checks both `pdf_sha256` and `UPPER(TRIM(po_number))` uniqueness in Postgres, runs `unpdf` coordinate extraction + arithmetic checks, and returns the draft payload.
5. On **Save as Draft / Submit**, `POST /api/pos` and `POST /api/pos/[id]/submit` re-compute `pdf_sha256` and re-run all checks server-side regardless of what the browser sent.

---

## Readable vs. Unreadable PDFs & Optional OCR Design

- **Readability Detection (`assessTextReadability` in `src/lib/pdf-parser.ts`):**
  1. Extracts `(x, y)` positioned text items via `unpdf` (`pdfjs-dist` serverless build).
  2. Rejects PDFs with `< 40` non-whitespace characters (catches image-only scans like `sample_9_scanned_image.pdf`).
  3. Checks clean printable ASCII + `₹` ratio (`>= 0.85`) and alphanumeric ratio (`>= 0.45`) to catch garbled/mojibake text layers (`sample_4_garbled.pdf` scores far below threshold due to Latin-1 symbol noise).
  4. Requires `>= 2` recognizable PO vocabulary keywords (`po`, `order`, `date`, `vendor`, `supplier`, `qty`, `total`, `amount`, `sku`, `description`).
  5. Unreadable PDFs return `extractionMethod: "manual"` with empty fields and an inline side-by-side PDF preview so the user never receives garbage.
- **How Optional OCR Would Be Added:**
  When `readable === false`, offer an opt-in **"Extract with OCR"** action that sends the PDF bytes to a vision/OCR backend (either self-hosted `PaddleOCR`/`RapidOCR` inside a VPC for data privacy, or Gemini Vision API with explicit user disclosure), normalizes the JSON into the exact same schema, and passes it through `validatePoChecks` and `checkDuplicatePoNumber` before allowing submission—never trusting OCR numbers without server math verification.

---

## 401 / 403 / 404 Choices & Permission Map

- **`401 Unauthorized`:** Returned when no valid JWT cookie or `Authorization: Bearer` header is present, or the user record no longer exists (`src/lib/auth.ts` -> `getAuthenticatedUser`).
- **`404 Not Found` (Own-Data Isolation):** Chosen over `403` when a Creator requests another creator's PO ID (`GET /api/pos/[id]`, `PATCH`, `POST .../submit`, `GET .../pdf`) or an Approver requests another creator's unsubmitted `DRAFT`, preventing PO ID enumeration (`src/lib/po-service.ts` -> `getPurchaseOrderDetailForUser`, `updatePurchaseOrderForUser`, `submitPurchaseOrderForUser`).
- **`403 Forbidden`:** Returned when an authenticated user lacks the required role (`CREATOR` vs `APPROVER`) or when an Approver attempts to approve/reject a PO they created (`lead1` self-approval guard in `src/lib/po-service.ts` -> `decidePurchaseOrderForUser`).
- **`409 Conflict`:** Returned on invalid state transitions (editing `SUBMITTED`/`APPROVED`, approving `DRAFT`, concurrent double-approve caught by `UPDATE ... WHERE id = $1 AND status = 'SUBMITTED' AND creator_id <> $2`), duplicate `po_number` (`purchase_orders_po_number_norm_uidx`), or duplicate PDF bytes (`purchase_orders_pdf_sha256_uidx`) without leaking owner or contents.

---

## Key Decisions, Libraries & Messiness Handled

- **Starter Template:** None (built from scratch with Next.js 16 App Router, TypeScript, Tailwind CSS v4).
- **Libraries:** `drizzle-orm` + `pg` (lightweight SQL with zero Prisma binary bloat), `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner` (`forcePathStyle: true` for Neon S3), `unpdf`, `bcryptjs`, `jose`, `zod`, `lucide-react`, `vitest`, and `pdf-lib` (dev fixture generator).
- **Money & Date Integrity:** Money stored strictly as `BIGINT` paise and validated via `BigInt` math (`±₹1` tolerance); dates stored ISO `YYYY-MM-DD` and rendered `DD-MM-YYYY`.
- **Messiness Handled:** Date formats (`15-11-2026`, `15/11/2026`, `15.11.2026`, `15 Nov 2026`), label variants (`PO Number`, `P.O. #`, `Order No.`, `Purchase Order No.`, `Supplier`/`Vendor`, `Grand Total`), Indian/standard currency (`₹`, `Rs.`, `INR`), multi-line wrapped descriptions (`MC-027`), multi-page tables, and dual duplicate detection (`po_number` + `pdf_sha256`).

---

## Known Limitations & Next Steps

- **Limitations:** Scanned/garbled PDFs currently require manual entry (with side-by-side preview); horizontal/rotated multi-table layouts or tax/discount sub-rows beyond `Qty × Unit Price = Amount` are not parsed automatically; abandoned uploads where the user never clicks Save remain in S3 without a TTL cleanup job.
- **Next Steps:** Add opt-in OCR (`RapidOCR` or Gemini Vision) behind server checks, add an S3 lifecycle rule for unlinked draft uploads, and add Playwright browser E2E tests in CI.
