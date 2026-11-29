# Architecture — PEP Brands Purchase Order (PO) Portal

This document describes the end-to-end architecture, data model, security & concurrency guarantees, 3-tier PDF/OCR pipeline, API surface, and operational design of the **PEP Brands Purchase Order Portal** (`mCaffeine & HYPHEN`).

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    User["Ops Creator / Finance Approver Browser"]
    Login["/login + 1-Click Seeded Cards"]
    Dash["/ Dashboard (RBAC Scoped List)"]
    NewPO["/pos/new (Upload, Pre-Loaded Samples, 3-Tier OCR)"]
    Detail["/pos/[id] (Edit, Replace PDF v1/v2, Approve/Reject, Audit)"]

    subgraph Vercel["Next.js 16 App Router (Vercel Serverless)"]
        Auth["src/lib/auth.ts (bcryptjs + HS256 JWT)"]
        UploadSign["POST /api/uploads/sign"]
        ParseAPI["POST /api/pos/parse (unpdf)"]
        OcrLocalAPI["POST /api/pos/parse-ocr-items"]
        OcrAiAPI["POST /api/pos/ocr-ai"]
        PoAPI["/api/pos/* (CRUD, Submit, Approve, Reject, PDF)"]
        SettingsAPI["/api/settings/ocr (ADMIN Toggle)"]
        HealthAPI["GET /health -> /api/health"]
        Service["src/lib/po-service.ts (Tx + Row Locks + State Machine)"]
        Math["src/lib/money-and-dates.ts (BigInt Paise + Milli-Units)"]
        Parser["src/lib/pdf-parser.ts (Readability + Coordinate Table Parser)"]
        StorageLib["src/lib/storage.ts (SigV4 + %PDF- + Size + SHA-256)"]
    end

    S3["Neon Private S3-Compatible Storage (uploads bucket)"]
    PG["Neon Serverless PostgreSQL (Pooled pg.Pool + Drizzle ORM)"]
    Gemini["Google Gemini API (gemini-3.5-flash-lite, Opt-In Fallback)"]

    User --> Login & Dash & NewPO & Detail
    User -- "1. Request SigV4 PUT URL" --> UploadSign
    User -- "2. Direct PUT (<= 5 MB)" --> S3
    User -- "Optional Tier-2 Client Web Worker (pdfjs-dist + tesseract.js)" --> OcrLocalAPI
    NewPO & Detail --> ParseAPI & OcrAiAPI & PoAPI & Dash

    Auth --> PG
    UploadSign --> StorageLib
    ParseAPI --> StorageLib & Parser & Math & PG
    OcrLocalAPI --> StorageLib & Parser & Math & PG
    OcrAiAPI --> StorageLib & Gemini & Math & PG
    PoAPI --> Service
    Service --> Math & PG
    StorageLib --> S3
    SettingsAPI --> PG
    HealthAPI --> PG
```

### Architectural Rationale & Platform Choices
- **Direct-to-S3 Signed Uploads (`src/app/api/uploads/sign/route.ts`, `src/lib/storage.ts`):** Vercel Hobby enforces a **4.5 MB** serverless request payload ceiling, whereas the specification requires **5 MB** (`MAX_PDF_BYTES = 5 * 1024 * 1024`). Minting a 10-minute (`600s`) SigV4 presigned `PUT` URL bypasses Next.js body limits while keeping bucket access private (`forcePathStyle: true` for Neon Object Storage).
- **Zero-Trust Server Re-Validation:** Every `/api/pos/parse`, `/api/pos/parse-ocr-items`, `/api/pos/ocr-ai`, `POST /api/pos`, and `PATCH /api/pos/[id]` re-verifies storage path ownership (`isOwnedStoragePath`), S3 `ContentLength`, `%PDF-` magic header, and `SHA-256` hash directly from S3 bytes.
- **Neon PostgreSQL (`src/db/index.ts`):** Uses a pooled `pg.Pool` (`max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 10000`) preferring `DATABASE_URL_POOLED` with fallback to `DATABASE_URL`. Neon suspends compute cleanly and wakes on demand (avoiding the ~7-day manual project pause seen on other free tiers).

---

## 2. Database Schema & Entity Relationships (`src/db/schema.ts`)

```mermaid
erDiagram
    users ||--o{ purchase_orders : creates
    users ||--o{ po_document_versions : uploads
    users ||--o{ po_action_history : performs
    users ||--o{ app_settings : updates
    purchase_orders ||--o{ po_line_items : contains
    purchase_orders ||--o{ po_document_versions : versions
    purchase_orders ||--o{ po_action_history : audits

    users {
        uuid id PK
        text username UK
        text email UK
        text password_hash
        text_array roles "CREATOR | APPROVER | ADMIN"
        text display_name
        timestamptz created_at
    }

    purchase_orders {
        uuid id PK
        text po_number "Unique UPPER(TRIM(po_number))"
        date po_date "ISO YYYY-MM-DD"
        text vendor_name
        bigint document_total_paise
        bigint calculated_total_paise
        boolean totals_match "Nullable: null when 0 line items"
        text extraction_method "text_layer | manual | ocr_tesseract | ocr_gemini"
        text status "DRAFT | SUBMITTED | APPROVED | REJECTED"
        uuid creator_id FK
        text pdf_storage_path
        text pdf_original_name
        text pdf_sha256 UK "Unique SHA-256 content hash"
        text rejection_reason
        timestamptz created_at
        timestamptz updated_at
    }

    po_line_items {
        uuid id PK
        uuid po_id FK
        integer line_order
        text sku
        text description
        numeric_12_3 quantity "CHECK > 0"
        bigint unit_price_paise "CHECK > 0"
        bigint line_total_paise "CHECK >= 0"
    }

    po_document_versions {
        uuid id PK
        uuid po_id FK
        integer version_number "v1, v2, ..."
        text pdf_storage_path
        text pdf_original_name
        text pdf_sha256
        uuid uploaded_by_id FK
        text uploaded_by_username
        text note
        timestamptz created_at
    }

    po_action_history {
        uuid id PK
        uuid po_id FK
        uuid actor_id FK
        text actor_username
        text action "CREATED | EDITED | SUBMITTED | RESUBMITTED | APPROVED | REJECTED"
        text from_status
        text to_status
        text remark
        timestamptz created_at
    }

    app_settings {
        text key PK "ai_ocr_enabled"
        text value
        uuid updated_by FK
        timestamptz updated_at
    }
```

### Schema Invariants & Constraints
1. **Normalized Case-Insensitive PO Number Uniqueness:** `purchase_orders_po_number_norm_uidx` on `UPPER(TRIM(po_number))` prevents duplicates with casing or surrounding spaces (e.g. `"po-2026-001 "` vs `"PO-2026-001"`).
2. **Exact Byte-Level Duplicate Blocking:** `purchase_orders_pdf_sha256_uidx` on `pdf_sha256` catches re-uploaded identical PDFs even if a creator alters the form's PO number field.
3. **Database `CHECK` Guards:** `purchase_orders_status_chk`, `po_line_items_qty_pos_chk`, `po_line_items_price_pos_chk`, and `po_line_items_total_nonneg_chk` enforce valid domains at the SQL engine layer as a final safety net.
4. **Nullable `totals_match`:** Left `null` when a PO has `0` line items (`"Line items not checked"` warning) so scanned/manual POs cannot silently register as mathematically verified.

---

## 3. Authentication, Authorization & RBAC (`src/lib/auth.ts`, `src/lib/po-service.ts`)

### Session & Token Design
- **Credentials:** `bcryptjs` (`cost = 10`) password hashing verified against username or normalized email (`authenticateCredentials`).
- **Token Issuance:** Signed with `jose` (`HS256`, `24h` TTL) and returned both in an `HttpOnly`, `SameSite=Lax` cookie (`pep_po_session`, `secure: true` in production) and JSON `{ user, token }` for Bearer API clients.
- **Verification Hardening:**
  - `verifySessionToken` pins `{ algorithms: ["HS256"] }` against algorithm confusion.
  - `extractTokenFromRequest` checks `Authorization: Bearer ...` first, then wraps cookie `decodeURIComponent` in `try/catch` to survive malformed cookie headers.
  - `getAuthenticatedUser` queries the `users` table on every authenticated request so deleted users or revoked roles take effect immediately.

### Permission Matrix & HTTP Status Codes

| Scenario | HTTP Status | Where Enforced | Rationale |
|---|---|---|---|
| Missing, expired, or deleted-user JWT | `401 Unauthorized` | Every protected `/api/**` handler | Caller is unauthenticated |
| Role mismatch (`APPROVER` creating/editing POs; `CREATOR` approving/rejecting; non-`ADMIN` calling `PATCH /api/settings/ocr`) | `403 Forbidden` | Route handlers + `po-service.ts` | Authenticated user lacks required capability |
| Dual-role (`lead1`) approving or rejecting own PO | `403 Forbidden` | `decidePurchaseOrderForUser` | Mandatory segregation of duties |
| AI OCR disabled globally via `AI_OCR_ENABLED` / `app_settings` | `403 Forbidden` | `POST /api/pos/ocr-ai` | Organization governance block |
| Creator accessing another creator's PO, Approver accessing another user's `DRAFT`, or malformed UUID | `404 Not Found` | `getPurchaseOrderDetailForUser`, `updatePurchaseOrderForUser`, `submitPurchaseOrderForUser`, `decidePurchaseOrderForUser`, `/api/uploads/...` | Prevents PO UUID enumeration across creators |
| Editing `SUBMITTED`/`APPROVED`, submitting non-`DRAFT`/`REJECTED`, deciding non-`SUBMITTED`, concurrent state conflict, or duplicate `po_number`/`pdf_sha256` (`23505`) | `409 Conflict` | `po-service.ts` + PostgreSQL unique indexes | Invalid state transition or uniqueness violation without leaking owner/data |
| Invalid payload, math check failure on submit, `> 5 MB` or non-`%PDF-` upload, missing rejection remark | `400 Bad Request` | Zod schemas, `validatePoChecks`, `storage.ts` | Client-fixable validation failure |

---

## 4. State Machine & Concurrency Controls (`src/lib/po-service.ts`)

```mermaid
stateDiagram-v2
    [*] --> DRAFT : POST /api/pos (Creator)
    [*] --> SUBMITTED : Save & Submit (POST /api/pos -> POST /submit)
    DRAFT --> DRAFT : PATCH /api/pos/[id] (Creator, optional PDF v2+)
    DRAFT --> SUBMITTED : POST /api/pos/[id]/submit (All checks pass)
    SUBMITTED --> APPROVED : POST /api/pos/[id]/approve (Approver != Creator)
    SUBMITTED --> REJECTED : POST /api/pos/[id]/reject (Approver != Creator + Reason)
    REJECTED --> REJECTED : PATCH /api/pos/[id] (Creator, Replace PDF v2+)
    REJECTED --> SUBMITTED : POST /api/pos/[id]/submit (Action = RESUBMITTED)
    APPROVED --> [*] : Permanently Locked
```

### Eliminating Race Conditions
- **Approve / Reject (`decidePurchaseOrderForUser`):** Executes a single **atomic conditional update** inside `db.transaction`:
  ```sql
  UPDATE purchase_orders
     SET status = $targetStatus, rejection_reason = $remarkOrNull, updated_at = NOW()
   WHERE id = $poId AND status = 'SUBMITTED' AND creator_id <> $userId
   RETURNING id, status;
  ```
  Two simultaneous clicks/requests can never both transition the row. If `0` rows match, a follow-up `SELECT` classifies the exact reason (`404` missing vs `403` self-approval vs `409` already transitioned).
- **Edit & Submit (`updatePurchaseOrderForUser`, `submitPurchaseOrderForUser`):** Acquires a pessimistic row lock (`SELECT ... FROM purchase_orders WHERE id = $poId FOR UPDATE`) inside the transaction before mutating line items, versioning PDFs, or validating transition checks — eliminating TOCTOU interleaving between a concurrent edit, submit, and approval.
- **Replacement Isolation (`resolveOwnedExcludePoId`):** Before ignoring `excludePoId` on duplicate hash/PO# checks during upload/OCR replacement, the server confirms `purchase_orders.creator_id = user.id` so no creator can probe another creator's PO IDs.

---

## 5. Upload, Extraction & 3-Tier OCR Request Pipeline

```mermaid
sequenceDiagram
    autonumber
    actor C as Creator Browser
    participant UI as NewPoClient / PoDetailClient
    participant API as Next.js Route Handlers
    participant S3 as Neon Private S3
    participant AI as Gemini API
    participant DB as Neon PostgreSQL

    C->>UI: Choose PDF (<= 5 MB) or Quick-Test Sample
    UI->>API: POST /api/uploads/sign (filename, sizeBytes)
    API-->>UI: Signed PUT URL + storagePath (pos/<userId>/<uuid>.pdf)
    UI->>S3: Direct HTTPS PUT (PDF bytes)
    UI->>API: POST /api/pos/parse (storagePath, excludePoId?)
    API->>S3: GetObject + ContentLength (<= 5 MB)
    API->>API: Validate %PDF- header + compute SHA-256
    API->>DB: Check pdf_sha256 & PO# uniqueness
    API->>API: unpdf -> assessTextReadability -> parsePositionedTextItems -> validatePoChecks
    API-->>UI: Extracted fields + checks + duplicate flags

    opt Tier 2: Unreadable scan (Explicit user click)
        UI->>UI: Web Worker (pdfjs-dist @ 2.5x + grayscale contrast + tesseract.js)
        UI->>API: POST /api/pos/parse-ocr-items (word bounding boxes)
        API->>S3: Re-verify %PDF- + SHA-256 + duplicates
        API->>API: parsePositionedTextItems(pages, "ocr_tesseract") + validatePoChecks
        API-->>UI: Normalized OCR extraction
    end

    opt Tier 3: Complex scan / shaded table (Explicit click + ADMIN enabled)
        UI->>API: POST /api/pos/ocr-ai (storagePath, excludePoId?)
        API->>DB: Check getOcrGovernanceStatus() & duplicateFile short-circuit
        API->>AI: POST gemini-3.5-flash-lite (x-goog-api-key header, strict JSON schema)
        AI-->>API: Raw JSON (no arithmetic auto-correction)
        API->>API: normalizeGeminiOcrPayload + validatePoChecks
        API-->>UI: Normalized AI extraction
    end

    C->>UI: Verify/Edit against PDF preview & Submit
    UI->>API: POST /api/pos (+ POST /api/pos/[id]/submit)
    API->>DB: Transactional save + line items + version + audit entry
```

### Readability & Geometric Parsing Details (`src/lib/pdf-parser.ts`)
1. **Readability Gate (`assessTextReadability`):** Fails closed (`readable: false` -> `extractionMethod: "manual"`) if any check trips:
   - Fewer than `40` non-whitespace characters (catches image-only scans `sample_9_scanned_image.pdf`, `sample_13_tilted_faint_scan.pdf`).
   - Printable ASCII + INR/punctuation ratio `< 0.85` OR alphanumeric ratio `< 0.45` (catches garbled font/mojibake PDFs like `sample_4_garbled.pdf`).
   - Fewer than `2` domain keywords from `PO_VOCAB`.
2. **Coordinate Table Parser (`parsePositionedTextItems`):**
   - **Tilted scan tolerance:** `groupItemsIntoRows` groups tokens using `adaptiveTol = 5.5 + Math.min(8, minDx * 0.035)` so slightly skewed rows align horizontally while keeping vertically tight rows separate.
   - **Flexible header detection:** Recognizes split 2-word headers (`Unit Price`, `Line Total`, `Rate (Rs.)`, `Amount`) and squashed OCR tokens (`unitprice`, `linetotal`), ignoring optional serial number (`Sr.`) columns.
   - **Unit/Description separation:** Non-pure-numeric tokens left of `cols.qtyLeft` (such as `Oil`, `5kg`) stay in `description` instead of corrupting `quantity`.
   - **Wrapped descriptions:** Continuation rows without SKU/numeric cells append onto the preceding line item's description (`MC-027`).
   - **Currency joining & totals:** Forward-only currency prefix joining (`"Rs." + "3,200.00"` or `"3,200" + "/-"`) prevents neighboring numbers from merging across columns; `PO Total` uses bottom-up scan (`fromBottom: true`).
3. **Browser Local OCR (`src/lib/browser-ocr.ts`):** Client-only dynamic import renders up to `MAX_OCR_PAGES = 5` pages at `RENDER_SCALE = 2.5` with contrast stretching (`lum > 215 -> 255`, `lum < 60 -> 0`) before calling `tesseract.js` (`OEM.LSTM_ONLY`, `PSM.SINGLE_BLOCK`). No document bytes touch external AI servers.
4. **AI OCR Governance & Fallback (`src/lib/settings.ts`, `src/lib/gemini-ocr.ts`):**
   - Resolution order: `AI_OCR_ENABLED=false|0` (`forced_off`) -> `AI_OCR_ENABLED=true|1` (`forced_on`) -> `app_settings` row -> defaults enabled iff `GEMINI_API_KEY` is configured.
   - Sends API key via `x-goog-api-key` header with a `25,000 ms` `AbortController` timeout, strips secrets from error logs/responses, skips remote API calls when `duplicateFile` is true, and passes all fields through deterministic `normalizeGeminiOcrPayload` + `validatePoChecks`.

---

## 6. Deterministic Money, Quantity & Date Validation (`src/lib/money-and-dates.ts`)

- **Overflow & Precision Bounds:** `MAX_PAISE = 9_999_999_999_999`, `MAX_QTY_MILLI = 999_999_999_000` (fits JS safe integers, PostgreSQL `bigint`, and `numeric(12,3)`).
- **Zero-Float Math:** `computeExpectedLineTotalPaise` evaluates `(BigInt(qtyMilli) * BigInt(unitPricePaise) + 500n) / 1000n`.
- **Checks Enforced Server-Side (`validatePoChecks`):**
  1. Required `poNumber`, valid UTC calendar `poDateIso` (`DD-MM-YYYY`, `DD/MM/YYYY`, `DD.MM.YYYY`, `DD Mon YYYY`, `DD-Mon-YYYY`, `YYYY-MM-DD`), `vendorName`, and positive `documentTotalPaise`.
  2. Each line item requires non-empty `sku`, non-empty `description`, `qtyMilli > 0`, `unitPricePaise > 0`, `lineTotalPaise >= 0`.
  3. Line math: `(expected > 0 && lineTotalPaise === 0)` OR `Math.abs(expected - lineTotalPaise) > 100` rejects submit.
  4. Header math: `0` lines -> `totalsMatch = null` + `"Line items not checked"` warning; `>= 1` lines -> `Math.abs(calculatedTotalPaise - documentTotalPaise) <= 100` (`±₹1`).

---

## 7. Security Headers, Observability & UI Ergonomics

- **HTTP Security Headers (`next.config.ts`):** `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin` across `/:path*`, plus `/health` rewrite to `/api/health`.
- **Health Endpoint (`src/app/api/health/route.ts`):** `force-dynamic`, probes PostgreSQL via `SELECT 1`, returns `200 { status: "ok", db: "connected", latencyMs }` or `503 { status: "error", db: "unreachable", requestId }`.
- **Structured Logging (`src/lib/logger.ts`):** Emits single-line JSON logs with ISO `timestamp`, `level`, `route`, and `requestId`. Never leaks stack traces or raw DB/LLM errors in API HTTP bodies (`500` returns `{ error, requestId }`).
- **UI Safeguards (`src/components/`):**
  - `LoginClient.tsx`: Runtime quick-fill buttons (`SEED_USER_PASSWORD` passed cleanly by `src/app/login/page.tsx` server component — absent from client bundles/README) + `?next=` redirect support.
  - `DashboardClient.tsx`: Filter tabs with live counts, search input, truncated rejection-reason subtitle on rejected rows, and `sticky right-0` Action column so `Open`/`Review` remains visible on laptop viewports.
  - `PoEditorForm.tsx` & `PoDetailClient.tsx`: Side-by-side responsive PDF preview, staged PDF replacement (`Apply extracted fields to form` without clobbering unsaved manual edits), version history (`v1`, `v2`, ...) switcher, itemized line-error banners, amber Local OCR / AI OCR callout buttons, and 2-step confirmation before final `Approve` / `Reject`.
  - Pre-loaded scenario-labeled samples (`src/lib/sample-catalog.ts` -> `public/sample-pdfs/`) + resettable demo DB (`npm run db:demo`).

---

## 8. Directory Map

```text
.
├── ai-session/
│   └── session_transcript.md      # 385-turn unedited AI session export (0 secret leaks)
├── docs/
│   ├── screenshots/               # Curated portal UI captures embedded in README.md
│   └── demo_walkthrough.mp4       # 2m22s live end-to-end walkthrough video
├── public/sample-pdfs/            # 12 pre-loaded evaluator PDFs (new POs + replacements)
├── samples/                       # Grouped raw PDF fixtures (01..05)
├── scripts/
│   ├── configure-storage-cors.ts  # Configures Neon S3 PUT CORS (npm run storage:cors)
│   ├── generate-sample-pdfs.ts    # Deterministic pdf-lib synthetic test fixture generator
│   ├── reset-and-seed-demo.ts     # Resets PO tables & seeds PO-2026-101..103 (npm run db:demo)
│   └── verify-api.ts              # Live adversarial HTTP/RBAC/concurrency test suite
├── src/
│   ├── app/
│   │   ├── api/                   # REST endpoints (auth, health, uploads, pos, settings/ocr)
│   │   ├── login/                 # Login page + server-injected SEED_USER_PASSWORD
│   │   ├── pos/new/               # Create PO & upload/sample/OCR workspace
│   │   ├── pos/[id]/              # View, edit, replace PDF, approve/reject, audit history
│   │   └── page.tsx               # Authenticated dashboard (RBAC scoped)
│   ├── components/                # Client UI components
│   ├── db/                        # pg.Pool, Drizzle schema, user seed script
│   └── lib/                       # auth, env, logger, money-and-dates, pdf-parser, ocr, po-service, storage, settings
├── tests/                         # Vitest suite (32 tests across 3 files)
├── next.config.ts                 # /health rewrite + security headers
├── drizzle.config.ts              # Drizzle schema migration config
└── .env.example                   # Required environment variable contract
```

---

## 9. Verification Commands & Known Limitations

- **Checks:** `npm run lint` (`tsc --noEmit`), `npm test` (`vitest run` -> `3` files, `32/32` passing tests), `npx tsx --env-file=.env scripts/verify-api.ts` (live API RBAC/race/duplicate suite).
- **Known Limitations & Production Roadmap:**
  1. **Abandoned S3 Uploads:** Direct browser `PUT`s that are never saved as a `DRAFT` remain in Neon S3; add a `staging/` prefix with a 24h S3 lifecycle expiration policy and move/tag on DB commit.
  2. **Complex Scanned Layouts:** Shaded table grids (`sample_4_garbled.pdf`) degrade browser `tesseract.js` cell segmentation; replace Tier-2/Tier-3 OCR with a private VPC Python `RapidOCR`/`PaddleOCR` worker for table-grade offline accuracy without external AI exposure.
  3. **Downstream ERP Integration & CI:** Wrap PO approvals in a transactional Outbox / AWS EventBridge event (`po.approved.v1`) and run Playwright E2E checks in GitHub Actions.
