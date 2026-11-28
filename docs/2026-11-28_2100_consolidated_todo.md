# PEP Brands PO Portal — Consolidated Master TODO, OCR Benchmark & Env Audit

- **Timestamp:** `2026-11-28 21:00 IST` (Deadline: `2026-11-28 22:00 IST`)
- **Production URL:** `https://mcaffeine-assignment.vercel.app`
- **Repository:** `https://github.com/vedant-asati/22JE1064_mCaffeine_FDE` (Head commit: `da8ddb6`)

---

## 1. Pre-Submission Final Checklist (Action Items Before 10:00 PM IST)

- [x] Core A: Login (`creator1`, `creator2`, `approver1`, `lead1`), RBAC (`401`/`403`/`404`/`409`/`400`), self-approval guard, atomic conditional `UPDATE`, append-only `po_action_history`.
- [x] Core B: Vercel deploy, Neon Postgres (`po_number` normalized unique index + `pdf_sha256` unique index), Neon private S3 bucket signed URLs, `/health` & `/api/health` (`200`/`503`), structured JSON logs, `.env.example`, no secret literals in git.
- [x] Part 1 + Optional OCR + PDF Versioning: `unpdf` L1/L2 parser, `BigInt` paise math, opt-in browser `tesseract.js` OCR, Superadmin-gated `gemini-3.5-flash-lite` fallback, PDF replacement with `po_document_versions` (`v1`/`v2`...), security headers (`SAMEORIGIN`, `nosniff`).
- [x] Section 6 Deliverables: ~2-page `README.md` with architecture/request journey/demo credentials + `ai-session/session_transcript.md` (unedited export, verified 0 secret leaks).
- [x] Automated Verification: `npx tsc --noEmit`, `30/30` Vitest unit tests (`tests/*.test.ts`), `npm run build`, and `23/23` live production checks (`scripts/verify-api.ts`) passed; demo POs reseeded (`PO-2026-101`, `PO-2026-102`, `PO-2026-103`).
- [ ] **Manual Browser Sanity Click-Through (Required by user before submitting):**
  1. Sign in as `creator1` at `https://mcaffeine-assignment.vercel.app/login` -> upload `sample_1_digital.pdf`, verify side-by-side preview & submit -> sign in as `approver1` -> approve.
  2. Upload `sample_2_mismatch.pdf` -> confirm math mismatch error blocks direct submit and saves as `DRAFT` -> fix total or inspect lines.
  3. Upload `sample_4_garbled.pdf` -> confirm safe manual fallback message (no garbage auto-fill) -> test **"Run Local OCR (In-browser)"** and **"Retry with AI OCR (Gemini)"**.
  4. Open `PO-2026-103` (`REJECTED`) as `creator1` -> test **"Replace PDF"** -> verify `"Apply extracted fields to form"` and `v1`/`v2` dropdown in PDF preview panel.
  5. Test `lead1` creating a PO, submitting, and confirming self-approval block (`403` / lock notice).
- [ ] **Submit Assignment:** Send live URL (`https://mcaffeine-assignment.vercel.app`), GitHub repo URL (`https://github.com/vedant-asati/22JE1064_mCaffeine_FDE`), and all 4 test account credentials.

---

## 2. Local OCR Performance Benchmark (Observed `2026-11-28`)

### Tier 1 — Deterministic `unpdf` Text Layer (`src/lib/pdf-parser.ts`)
| Fixture | Latency | Readable | Extracted Lines | Math Match |
|---|---:|---|---|---|
| `sample_1_digital.pdf` | `14.7 ms` | `true` | `5` | `true` |
| `sample_2_mismatch.pdf` | `18.8 ms` | `true` | `3` | `false` (expected) |
| `sample_3_resent.pdf` | `10.0 ms` | `true` | `5` | `true` |
| `sample_4_garbled.pdf` | `5.5 ms` | `false` (`manual`) | `0` | `null` |
| `sample_6_messy_formats.pdf` | `3.4 ms` | `true` | `2` | `true` |
| `sample_7_boxed_digital.pdf` | `5.6 ms` | `true` | `4` | `true` |
| `sample_8_multipage.pdf` | `4.7 ms` | `true` | `4` | `true` |
| `sample_10_decimal_qty.pdf` | `5.7 ms` | `true` | `2` | `true` |
| `sample_11_large_po.pdf` | `7.8 ms` | `true` | `8` | `true` |
| `sample_5_line_mismatch.pdf` | `2.9 ms` | `true` | `1` | `true` (line error flagged) |
| `sample_12_po_total_mismatch.pdf` | `3.0 ms` | `true` | `2` | `false` |
| `sample_9_scanned_image.pdf` | `0.6 ms` | `false` (`manual`) | `0` | `null` |
| `sample_13_tilted_faint_scan.pdf` | `0.8 ms` | `false` (`manual`) | `0` | `null` |

### Tier 2 — Local Browser `tesseract.js` (`eng` LSTM + fixed word-box parser)
- Benchmarked on `180 DPI` rendered raster images:
  - **`sample_9_scanned_image.pdf`:** Cold worker/traineddata init `34,324 ms` (cached: `353 ms`), OCR recognition `589 ms` -> **Extracted `PO-2026-009`, `₹18,000.00`, `1` line item, `match=true`**.
  - **`sample_4_garbled.pdf`:** Warm init `353 ms`, OCR recognition `1,104 ms` -> Correctly found `PO Total = ₹1,91,400.00`, while boxed table cells yielded `lines=0` and `P0O-2026-005` typo (confirming why opt-in Tier-2 + Tier-3 AI fallback is ideal UX).

### Tier 3 — Gemini AI OCR (`gemini-3.5-flash-lite` via `src/lib/gemini-ocr.ts`)
- **`sample_4_garbled.pdf`:** `2,631 ms` -> `PO-2026-005`, `4` lines, `match=true`.
- **`sample_9_scanned_image.pdf`:** `2,603 ms` -> `PO-2026-009`, `1` line, `match=true`.

---

## 3. Gemini API Rate-Limit Handling (`src/lib/gemini-ocr.ts` & `/api/pos/ocr-ai`)

- **Current protections:**
  1. **Zero automatic calls:** Gemini is never auto-triggered on upload/parse; Tier-1 `unpdf` runs first and Gemini only runs when a Creator explicitly clicks **"Retry with AI OCR (Gemini)"**.
  2. **Pre-call dedup & kill switch:** `/api/pos/ocr-ai` checks `AI_OCR_ENABLED` (`403` when disabled) and skips calling Gemini if `duplicateFile` (matching `pdf_sha256`) is true.
  3. **Timeout & explicit `429` handling:** Uses a `25s` `AbortController` (`504` on timeout) and catches `res.status === 429` cleanly, returning `429` with `"AI OCR free-tier rate limit reached. Please try again in a moment or enter manually."`
- **Remaining rate-limit gaps (backlog if traffic grows):**
  - No automatic exponential-backoff retry on transient `429`/`503`.
  - No fallback model list (only single `GEMINI_OCR_MODEL`).
  - No per-user cooldown/cache if a user clicks Retry repeatedly on the same storage object.

---

## 4. Environment Variables Audit (`.env` vs Code vs Vercel)

- **All existing exported keys are sufficient — NO new required env vars need to be added to `.env` or Vercel.**
- Keys currently present in `.env`:
  `DATABASE_URL`, `DATABASE_URL_POOLED`, `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `AUTH_JWT_SECRET`, `SEED_USER_PASSWORD`, `GEMINI_API_KEY`.
- **Two optional override keys** referenced in `src/lib` (neither required right now):
  - `GEMINI_OCR_MODEL` — defaults to `"gemini-3.5-flash-lite"`.
  - `AI_OCR_ENABLED` — defaults ON when `GEMINI_API_KEY` is set; export `AI_OCR_ENABLED=false` on Vercel only if you want to disable Gemini AI OCR globally without deleting `GEMINI_API_KEY`.

---

## 5. Post-Submission Engineering Backlog (Medium / Low / Optional)

- [ ] **Medium — Rate-limit resilience:** Add 1 jittered backoff retry (or secondary fallback model) for `429`/`503` in `src/lib/gemini-ocr.ts` + per-`storagePath` OCR result cache in memory/DB.
- [ ] **Medium — Historical PDF SHA-256 & DB composite constraints:** Check `po_document_versions.pdf_sha256` alongside `purchase_orders.pdf_sha256` in `checkDuplicatePdfHash`, and add unique indexes on `(po_id, version_number)` and `(po_id, line_order)`.
- [ ] **Medium — Layout/table robustness in `pdf-parser.ts`:** Adaptive Y-row clustering for skewed scans, preserve `<= 0` rows for `lineErrors` display, broaden right-column header coordinate tolerances, and check watermarked scan ratio.
- [ ] **Medium — Offline service-layer tests:** Add Vitest integration/mocked unit tests specifically exercising `po-service.ts` transitions and `resolveOwnedExcludePoId`.
- [ ] **Low — Self-hosted OCR & S3 hygiene:** Self-host `pdfjs-dist` worker/`tesseract` traineddata in `public/`, upgrade Tier-2 to VPC `RapidOCR`/`PaddleOCR`, clean orphaned S3 blobs via lifecycle policy or `DeleteObjectCommand`, and optionally wire a Superadmin UI toggle if a 5th `ADMIN` role is desired in production.
- [ ] **Low — Minor UX polish:** Unsaved-changes `beforeunload` confirmation on `PoEditorForm.tsx`, inline `"Re-extract attached PDF"` button on existing Drafts, and automated Playwright browser E2E suite in CI.
