# Multidimensional Architecture & Execution Plan

- **Project:** PEP Brands Purchase Order (PO) Workflow & PDF Extraction Portal
- **Author:** Vedant Asati (Admission No: `22JE1064`)
- **Created:** 2026-11-28 16:20 IST
- **Repository:** `https://github.com/vedant-asati/mcaffeine-assignment`

---

## 1. Architecture Overview

- **Monorepo Stack:** Next.js (App Router, TypeScript, Tailwind CSS) deployed on **Vercel** (Hobby, no credit card).
- **Database:** PostgreSQL on **Neon** (or **Supabase Postgres** via `DATABASE_URL`) using **Drizzle ORM** + `pg`.
- **Object Storage:** **Supabase Storage** private bucket (`po-documents`) accessed server-side with `SUPABASE_SERVICE_ROLE_KEY`. Short-lived signed URLs are used for both direct upload (bypassing Vercel Hobby's 4.5 MB request body limit for 5 MB PDFs) and authorized viewing/downloading.
- **PDF Parsing:** Deterministic text-layer extraction via `unpdf` (`pdfjs-dist` serverless wrapper) using `(x, y)` coordinates for multi-column headers, table column alignment, and wrapped line-item descriptions. Garbled/scanned text layers are detected via readability heuristics and routed to manual entry.

### Request Journey (Upload -> Parse -> Save Draft)
```text
Browser
  ├─(1) POST /api/uploads/sign {filename, sizeBytes, contentType}
  │      └─> Next.js API: verify JWT + CREATOR role + PDF type + <=5MB
  │      └─> Supabase Storage: createSignedUploadUrl("pos/<userId>/<uuid>.pdf")
  ├─(2) PUT <signedUrl> (direct browser upload to private Supabase bucket)
  ├─(3) POST /api/pos/parse {storagePath, originalFilename}
  │      └─> Next.js API: verify path starts with pos/<userId>/
  │      └─> Download PDF bytes from Supabase Storage, verify %PDF- header + <=5MB
  │      └─> Extract text + (x,y) items via unpdf; check readability (reject garbled)
  │      └─> Run server checks (required fields, currency/date parse, line & PO maths, duplicate PO check)
  │      └─> Return extracted PO JSON + check flags (never leaks duplicate owner)
  └─(4) User reviews/fixes in editable form -> POST /api/pos
         └─> Re-run all server checks -> Insert purchase_orders + po_line_items + po_action_history ('CREATED')
```

---

## 2. Database Schema & Invariants

1. **`users`**
   - `id (uuid PK)`, `username (unique)`, `email (unique)`, `password_hash (bcrypt via bcryptjs)`, `roles (text[] — ['CREATOR'], ['APPROVER'], ['CREATOR','APPROVER'])`, `display_name`, `created_at`.
   - Seeded users: `creator1` (`CREATOR`), `creator2` (`CREATOR`), `approver1` (`APPROVER`), `lead1` (`CREATOR`, `APPROVER`).
2. **`purchase_orders`**
   - `id (uuid PK)`, `po_number (text NOT NULL)`, `po_date (date NOT NULL — ISO YYYY-MM-DD)`, `vendor_name (text NOT NULL)`
   - `document_total_paise (bigint NOT NULL)`, `calculated_total_paise (bigint NOT NULL)`, `totals_match (boolean — NULL when 0 line items)`
   - `extraction_method (text NOT NULL — 'text_layer' | 'manual' | 'ocr_gemini')`
   - `status (text NOT NULL DEFAULT 'DRAFT' CHECK IN ('DRAFT','SUBMITTED','APPROVED','REJECTED'))`
   - `creator_id (uuid NOT NULL FK -> users.id)`, `pdf_storage_path (text NOT NULL)`, `pdf_original_name (text NOT NULL)`, `rejection_reason (text)`
   - `created_at`, `updated_at`.
   - **Unique Index:** `CREATE UNIQUE INDEX purchase_orders_po_number_norm_uidx ON purchase_orders (UPPER(TRIM(po_number)))` — enforces duplicate PO rejection at the database layer across all creators and statuses.
3. **`po_line_items`**
   - `id (uuid PK)`, `po_id (uuid FK -> purchase_orders.id ON DELETE CASCADE)`, `line_order (int)`
   - `sku (text NOT NULL)`, `description (text NOT NULL)`, `quantity (numeric(12,3) > 0)`, `unit_price_paise (bigint > 0)`, `line_total_paise (bigint >= 0)`.
4. **`po_action_history`** (append-only; zero `UPDATE`/`DELETE` endpoints)
   - `id (uuid PK)`, `po_id (uuid FK -> purchase_orders.id ON DELETE CASCADE)`, `actor_id (uuid FK -> users.id)`, `actor_username (text NOT NULL)`
   - `action ('CREATED' | 'EDITED' | 'SUBMITTED' | 'RESUBMITTED' | 'APPROVED' | 'REJECTED')`, `from_status`, `to_status`, `remark`, `created_at (timestamptz DEFAULT NOW())`.

**Precision Rules:** Money is stored as `BIGINT` paise and checked with `BigInt` arithmetic (no floats). Dates are stored ISO `YYYY-MM-DD` and displayed `DD-MM-YYYY`.

---

## 3. API Endpoints & Server-Enforced Authorization Matrix

| Endpoint | Who | Server Rules Enforced |
|---|---|---|
| `GET /api/health` | Public | Runs `SELECT 1`; returns `200` if DB reachable, `503` if unreachable. |
| `POST /api/auth/login` | Public | Username or email + password; bcrypt verify; sets `HttpOnly` JWT cookie + returns token for API clients. |
| `POST /api/auth/logout` | Any | Clears auth cookie. |
| `GET /api/auth/me` | Auth (`401`) | Returns `{ id, username, email, roles, displayName }`. |
| `POST /api/uploads/sign` | `CREATOR` (`401`/`403`) | Validates `.pdf` / `application/pdf` and `0 < sizeBytes <= 5MB`; returns signed upload URL under `pos/<userId>/<uuid>.pdf`. |
| `POST /api/pos/parse` | `CREATOR` (`401`/`403`) | Verifies `storagePath` prefix `pos/<userId>/`, downloads bytes, checks `%PDF-` + size, parses text layer or flags unreadable/garbled, runs math & duplicate checks. |
| `GET /api/pos` | Auth (`401`) | Creators see only own POs; Approvers see `SUBMITTED`/`APPROVED`/`REJECTED` across creators (never other creators' `DRAFT`s); `lead1` sees own POs + non-drafts from others. |
| `POST /api/pos` | `CREATOR` (`401`/`403`) | Validates all fields + checks; inserts `DRAFT` + `CREATED` history; `23505` unique violation returns `409` without revealing owner/contents. |
| `GET /api/pos/[id]` | Auth (`401`) | Creator without `APPROVER` gets `404` on others' POs; Approver gets `404` on others' `DRAFT`s; returns PO, line items, and action history. |
| `GET /api/pos/[id]/pdf` | Auth (`401`) | Same visibility check as `GET /api/pos/[id]`; returns 60s signed Supabase download URL (or redirects). |
| `PATCH /api/pos/[id]` | PO Creator (`401`/`403`/`404`/`409`) | Must have `CREATOR` role (`403`), must own PO (`404`), status must be `DRAFT` or `REJECTED` (`409` if `SUBMITTED`/`APPROVED`); replaces line items + logs `EDITED`. |
| `POST /api/pos/[id]/submit` | PO Creator (`401`/`403`/`404`/`409`/`400`) | Must own PO (`404`), status `DRAFT` or `REJECTED` (`409`), re-runs all server checks (`400` if math/fields fail); transitions to `SUBMITTED`, logs `SUBMITTED` or `RESUBMITTED`. |
| `POST /api/pos/[id]/approve` | Non-creator `APPROVER` (`401`/`403`/`404`/`409`) | Must have `APPROVER` (`403`); `creatorId !== user.id` (`403` if self, e.g., `lead1`); atomic conditional `UPDATE ... WHERE id=$1 AND status='SUBMITTED' AND creator_id<>$2`; logs `APPROVED`. |
| `POST /api/pos/[id]/reject` | Non-creator `APPROVER` (`401`/`403`/`404`/`409`/`400`) | Same role + non-creator checks; requires non-empty `reason` (`400`); atomic conditional update to `REJECTED`; stores `rejection_reason` + logs `REJECTED`. |

---

## 4. Concurrency, Edge Cases & Failure Paths

- **Atomic Approval/Rejection:** Inside `db.transaction`, `UPDATE purchase_orders SET ... WHERE id = $id AND status = 'SUBMITTED' AND creator_id <> $actorId RETURNING *`. If 0 rows return, query PO to distinguish `404` (not found), `403` (self-approval), or `409` (already decided or not yet submitted). Simultaneous clicks cannot double-approve.
- **Garbled / Scanned Text Layer (`sample_4_garbled.pdf`):** Readability scoring checks:
  1. Non-whitespace length >= 40,
  2. Clean printable ASCII/Rupee ratio >= 0.85 (rejects Latin-1/control mojibake like `×¸÷ ¿«°×¦¶`),
  3. At least 2 recognizable PO tokens (`po`, `order`, `date`, `vendor`, `supplier`, `qty`, `total`, `amount`, `sku`, `description`).
  If any fail -> `extractionMethod: "unreadable"` and UI displays manual entry form with zero garbage pre-filled.
- **PDF Layout Variations (`sample_1`, `sample_2`, `sample_3`):**
  - Header labels: `PO Number`, `P.O. #`, `Order No.`, `Purchase Order No.`.
  - Date formats: `DD-MM-YYYY`, `DD/MM/YYYY`, `DD.MM.YYYY`, `DD Mon YYYY` (calendar-validated to `YYYY-MM-DD`).
  - Currency formats: `₹1,24,500.00`, `Rs. 124500`, `INR 1,24,500`, `124,500` -> exact integer paise.
  - Multi-column header splitting via `x`-coordinates so `Delivery:` / `Payment:` on the right doesn't pollute `Vendor:`.
  - Wrapped descriptions (`sample_1` `MC-027` two-line description) merged into the preceding row when SKU/Qty/Price/Amount columns are empty.
- **Zero Line Items:** Server returns `totalsMatch: null` and warning `"Line items not checked"` rather than silently passing.
- **Error Handling & Logs:** Centralized wrapper logs `{ timestamp, level, route, requestId, errorMessage, stack }` to stdout/stderr (Vercel logs) and returns sanitized `{ error, requestId }` to users (zero stack traces).

---

## 5. Security & Secrets Hygiene

- Secrets stored strictly in `.env` (gitignored) and Vercel Environment Variables; `.env.example` contains variable names only.
- Passwords hashed with `bcryptjs` (cost factor 10+).
- Private Supabase Storage bucket (`po-documents`) — no public URLs; server authorizes every upload path and download link.
- Server re-validates all checks on `POST /api/pos`, `PATCH /api/pos/[id]`, and `POST /api/pos/[id]/submit` regardless of what the client sends.

---

## 6. Test Strategy & Milestones

- **Automated Unit/Parser Tests (`vitest`):**
  - Currency & date edge cases, integer paise math tolerance (`<= ₹1`), empty line items warning.
  - Real fixture tests against `sample_1_digital.pdf`, `sample_2_mismatch.pdf`, `sample_3_resent.pdf`, and `sample_4_garbled.pdf`.
- **Adversarial API Tests (`curl` against local & deployed URL):**
  - `401` unauthenticated, `403` role & `lead1` self-approval, `404` cross-creator access (`creator1` vs `creator2`), `409` double-approve & edit-after-submit, `400` empty rejection reason, `409` duplicate PO without owner leak, `503` `/api/health` when DB unreachable.
- **Milestones:**
  1. **M1:** Next.js scaffold + `/api/health` + DB schema + initial Vercel deployment.
  2. **M2:** Core A (Auth, 4 test users, PO workflow, atomic approve/reject, append-only history).
  3. **M3:** Core B + Part 1 (Supabase private storage, `unpdf` L1+L2 extractor, garbled detection, math/duplicate checks).
  4. **M4:** Role-based UI, adversarial verification on live URL, 2-page `README.md`, `/ai-session/` export, final commits.
