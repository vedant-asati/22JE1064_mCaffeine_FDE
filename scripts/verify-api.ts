/**
 * End-to-end adversarial API verification script against a running server
 * (local http://localhost:3000 or deployed https://<app>.vercel.app).
 *
 * Usage:
 *   BASE_URL=http://localhost:3000 SEED_USER_PASSWORD=... npx tsx scripts/verify-api.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const PASSWORD = process.env.SEED_USER_PASSWORD;

if (!PASSWORD) {
  console.error("Missing SEED_USER_PASSWORD env var.");
  process.exit(1);
}

async function login(identifier: string): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password: PASSWORD }),
  });
  assert.equal(res.status, 200, `Login failed for ${identifier}`);
  const data = (await res.json()) as { token: string };
  assert.ok(data.token, `Missing token for ${identifier}`);
  return data.token;
}

async function api(
  method: string,
  urlPath: string,
  token?: string,
  body?: unknown
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

async function uploadAndParseSample(
  token: string,
  filename: string,
  dir = "tmp/FDE_Assignment"
) {
  const filePath = path.resolve(process.cwd(), dir, filename);
  const bytes = fs.readFileSync(filePath);

  const sign = await api("POST", "/api/uploads/sign", token, {
    filename,
    sizeBytes: bytes.byteLength,
    contentType: "application/pdf",
  });
  assert.equal(sign.status, 200, `Sign upload failed for ${filename}: ${JSON.stringify(sign.json)}`);

  const putRes = await fetch(sign.json.signedUrl as string, {
    method: "PUT",
    headers: { "Content-Type": "application/pdf" },
    body: bytes,
  });
  assert.equal(putRes.ok, true, `Object storage PUT failed for ${filename}: ${putRes.status}`);

  const parse = await api("POST", "/api/pos/parse", token, {
    storagePath: sign.json.storagePath,
    originalFilename: filename,
  });
  assert.equal(parse.status, 200, `Parse failed for ${filename}`);
  return parse.json;
}

async function main() {
  console.log(`Verifying API at ${BASE_URL} ...`);

  // 1. Health check (/api/health and /health rewrite)
  const health = await api("GET", "/api/health");
  assert.equal(health.status, 200, `Health check failed: ${JSON.stringify(health.json)}`);
  assert.equal(health.json.status, "ok");
  const rootHealth = await api("GET", "/health");
  assert.equal(rootHealth.status, 200, `/health rewrite check failed: ${rootHealth.status}`);
  console.log("✓ /api/health & /health OK");

  // 2. Unauthenticated rejected with 401
  const unauth = await api("GET", "/api/pos");
  assert.equal(unauth.status, 401);
  console.log("✓ Unauthenticated GET /api/pos -> 401");

  // 3. Log in all 4 test users
  const [c1, c2, a1, l1] = await Promise.all([
    login("creator1"),
    login("creator2"),
    login("approver1"),
    login("lead1"),
  ]);
  console.log("✓ All 4 test users logged in");

  // 4. Approver1 cannot create/upload (403)
  const appUpload = await api("POST", "/api/uploads/sign", a1, {
    filename: "test.pdf",
    sizeBytes: 1024,
    contentType: "application/pdf",
  });
  assert.equal(appUpload.status, 403);
  console.log("✓ Approver-only user blocked from upload -> 403");

  // 5. Oversized PDF (>5MB) rejected (400)
  const bigSign = await api("POST", "/api/uploads/sign", c1, {
    filename: "huge.pdf",
    sizeBytes: 6 * 1024 * 1024,
    contentType: "application/pdf",
  });
  assert.equal(bigSign.status, 400);
  console.log("✓ Oversized PDF (>5MB) rejected -> 400");

  // 6. Upload & parse sample_1_digital.pdf
  const uniqueSuffix = Date.now().toString().slice(-4);
  const s1 = await uploadAndParseSample(c1, "sample_1_digital.pdf");
  assert.equal(s1.readable, true);
  assert.equal(s1.poNumber, "PO-2026-001");

  // Use unique PO number for repeatable test runs unless DB is clean
  const poNum1 = s1.duplicatePo ? `PO-2026-${uniqueSuffix}` : (s1.poNumber as string);
  const create1 = await api("POST", "/api/pos", c1, {
    poNumber: poNum1,
    poDate: s1.poDateIso,
    vendorName: s1.vendorName,
    documentTotal: Number(s1.documentTotalPaise) / 100,
    extractionMethod: s1.extractionMethod,
    pdfStoragePath: s1.storagePath,
    pdfOriginalName: s1.originalFilename,
    lineItems: (s1.lineItems as Array<Record<string, unknown>>).map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPrice: Number(l.unitPricePaise) / 100,
      lineTotal: Number(l.lineTotalPaise) / 100,
    })),
  });
  assert.equal(create1.status, 201, `Create PO failed: ${JSON.stringify(create1.json)}`);
  const po1Id = create1.json.id as string;
  console.log(`✓ Created PO ${poNum1} (${po1Id})`);

  // 7. Duplicate PO blocked (409) without leaking owner
  const dupCreate = await api("POST", "/api/pos", c2, {
    poNumber: poNum1,
    poDate: "2026-11-15",
    vendorName: "Other Vendor",
    documentTotal: 1000,
    extractionMethod: "manual",
    pdfStoragePath: (await uploadAndParseSample(c2, "sample_3_resent.pdf")).storagePath,
    pdfOriginalName: "sample_3_resent.pdf",
    lineItems: [],
  });
  assert.equal(dupCreate.status, 409);
  assert.equal(String(dupCreate.json.error).includes("creator1"), false);
  console.log("✓ Duplicate PO blocked with 409 without leaking owner");

  // 7b. Identical PDF bytes uploaded under a different filename AND different PO number blocked by SHA-256 (409)
  const renamedDup = await uploadAndParseSample(c2, "sample_1_digital.pdf");
  assert.equal(renamedDup.duplicateFile, true);
  const shaCreate = await api("POST", "/api/pos", c2, {
    poNumber: `PO-RENAMED-${uniqueSuffix}`,
    poDate: "2026-11-15",
    vendorName: "ABC Industries",
    documentTotal: 254200,
    extractionMethod: "text_layer",
    pdfStoragePath: renamedDup.storagePath,
    pdfOriginalName: "renamed_copy.pdf",
    lineItems: [],
  });
  assert.equal(shaCreate.status, 409);
  assert.match(String(shaCreate.json.error), /SHA-256/i);
  console.log("✓ Identical PDF bytes renamed + different PO number blocked by SHA-256 -> 409");

  // 8. Creator2 cannot open Creator1's PO (404) or its PDF (404)
  const c2Read = await api("GET", `/api/pos/${po1Id}`, c2);
  assert.equal(c2Read.status, 404);
  const c2Pdf = await api("GET", `/api/pos/${po1Id}/pdf?mode=json`, c2);
  assert.equal(c2Pdf.status, 404);
  console.log("✓ Creator2 opening Creator1's PO & PDF -> 404");

  // 8b. Creator1 can get signed PDF URL and download valid %PDF bytes
  const c1Pdf = await api("GET", `/api/pos/${po1Id}/pdf?mode=json`, c1);
  assert.equal(c1Pdf.status, 200);
  const pdfDownload = await fetch(c1Pdf.json.url as string);
  assert.equal(pdfDownload.ok, true);
  const pdfBuf = new Uint8Array(await pdfDownload.arrayBuffer());
  assert.equal(String.fromCharCode(...pdfBuf.slice(0, 5)), "%PDF-");
  console.log("✓ Signed private bucket PDF download returns valid %PDF- bytes");

  // 9. Creator1 cannot approve own PO (403)
  const c1Approve = await api("POST", `/api/pos/${po1Id}/approve`, c1, {});
  assert.equal(c1Approve.status, 403);
  console.log("✓ Creator1 approving PO -> 403");

  // 10. Approver1 cannot approve DRAFT (409)
  const a1DraftApprove = await api("POST", `/api/pos/${po1Id}/approve`, a1, {});
  assert.equal(a1DraftApprove.status, 409);
  console.log("✓ Approving DRAFT PO -> 409");

  // 11. Submit PO1 -> SUBMITTED
  const sub1 = await api("POST", `/api/pos/${po1Id}/submit`, c1);
  assert.equal(sub1.status, 200);
  console.log("✓ Creator1 submitted PO");

  // 12. Creator1 cannot edit while SUBMITTED (409)
  const editSub = await api("PATCH", `/api/pos/${po1Id}`, c1, {
    poNumber: poNum1,
    poDate: "2026-11-15",
    vendorName: "Tampered",
    documentTotal: 100,
    lineItems: [],
  });
  assert.equal(editSub.status, 409);
  console.log("✓ Editing SUBMITTED PO -> 409");

  // 13. Empty rejection reason rejected (400)
  const emptyReject = await api("POST", `/api/pos/${po1Id}/reject`, a1, { reason: "   " });
  assert.equal(emptyReject.status, 400);
  console.log("✓ Empty rejection reason -> 400");

  // 14. Approver1 rejects with reason -> REJECTED
  const rej1 = await api("POST", `/api/pos/${po1Id}/reject`, a1, {
    reason: "Price mismatch on MC-001",
  });
  assert.equal(rej1.status, 200);
  console.log("✓ Approver1 rejected PO with reason");

  // 15. Creator1 edits and resubmits -> SUBMITTED
  const editRej = await api("PATCH", `/api/pos/${po1Id}`, c1, {
    poNumber: poNum1,
    poDate: s1.poDateIso,
    vendorName: s1.vendorName,
    documentTotal: Number(s1.documentTotalPaise) / 100,
    lineItems: (s1.lineItems as Array<Record<string, unknown>>).map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPrice: Number(l.unitPricePaise) / 100,
      lineTotal: Number(l.lineTotalPaise) / 100,
    })),
  });
  assert.equal(editRej.status, 200);
  const resub1 = await api("POST", `/api/pos/${po1Id}/submit`, c1);
  assert.equal(resub1.status, 200);
  console.log("✓ Creator1 fixed and resubmitted PO");

  // 16. Concurrent double-approve race: only ONE succeeds (200), second gets 409
  const [race1, race2] = await Promise.all([
    api("POST", `/api/pos/${po1Id}/approve`, a1, { remark: "Race 1" }),
    api("POST", `/api/pos/${po1Id}/approve`, a1, { remark: "Race 2" }),
  ]);
  const statuses = [race1.status, race2.status].sort();
  assert.deepEqual(statuses, [200, 409], `Expected [200, 409], got ${statuses}`);
  console.log("✓ Concurrent double-approve race -> strictly [200, 409]");

  // 17. Lead1 creates & submits a PO (using distinct sample_6), then tries to approve own PO -> 403
  const leadPoNum = `PO-LEAD-${uniqueSuffix}`;
  const sLead = await uploadAndParseSample(
    l1,
    "sample_6_messy_formats.pdf",
    "samples/01_valid_digital"
  );
  const createLead = await api("POST", "/api/pos", l1, {
    poNumber: leadPoNum,
    poDate: sLead.poDateIso,
    vendorName: sLead.vendorName,
    documentTotal: Number(sLead.documentTotalPaise) / 100,
    extractionMethod: sLead.extractionMethod,
    pdfStoragePath: sLead.storagePath,
    pdfOriginalName: sLead.originalFilename,
    lineItems: (sLead.lineItems as Array<Record<string, unknown>>).map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPrice: Number(l.unitPricePaise) / 100,
      lineTotal: Number(l.lineTotalPaise) / 100,
    })),
  });
  assert.equal(createLead.status, 201);
  const leadPoId = createLead.json.id as string;
  assert.equal((await api("POST", `/api/pos/${leadPoId}/submit`, l1)).status, 200);
  const selfApprove = await api("POST", `/api/pos/${leadPoId}/approve`, l1, {});
  assert.equal(selfApprove.status, 403);
  console.log("✓ Lead1 blocked from approving own PO -> 403");

  // 18. Sample 2 mismatch blocked on submit
  const s2 = await uploadAndParseSample(c1, "sample_2_mismatch.pdf");
  const mismatchPoNum = `PO-MIS-${uniqueSuffix}`;
  const createMis = await api("POST", "/api/pos", c1, {
    poNumber: mismatchPoNum,
    poDate: s2.poDateIso,
    vendorName: s2.vendorName,
    documentTotal: Number(s2.documentTotalPaise) / 100,
    extractionMethod: s2.extractionMethod,
    pdfStoragePath: s2.storagePath,
    pdfOriginalName: s2.originalFilename,
    lineItems: (s2.lineItems as Array<Record<string, unknown>>).map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPrice: Number(l.unitPricePaise) / 100,
      lineTotal: Number(l.lineTotalPaise) / 100,
    })),
  });
  assert.equal(createMis.status, 201);
  const subMis = await api("POST", `/api/pos/${createMis.json.id}/submit`, c1);
  assert.equal(subMis.status, 400);
  console.log("✓ Sample 2 math mismatch saved as DRAFT and blocked on submit -> 400");

  // 19. Sample 4 garbled detected as unreadable
  const s4 = await uploadAndParseSample(c1, "sample_4_garbled.pdf");
  assert.equal(s4.readable, false);
  assert.equal(s4.extractionMethod, "manual");
  console.log("✓ Sample 4 garbled detected cleanly as unreadable -> manual");

  // 20. Superadmin-only OCR governance check (creator1 and approver1 get 403 on PATCH /api/settings/ocr)
  const ocrCfg = await api("GET", "/api/settings/ocr", c1);
  assert.equal(ocrCfg.status, 200);
  assert.equal((await api("PATCH", "/api/settings/ocr", c1, { aiOcrEnabled: false })).status, 403);
  assert.equal((await api("PATCH", "/api/settings/ocr", a1, { aiOcrEnabled: false })).status, 403);
  console.log("✓ Superadmin AI OCR governance blocks creator1 and approver1 -> 403");

  // 21. Tier-2 server parse-ocr-items check
  const s7 = await uploadAndParseSample(c1, "sample_7_boxed_digital.pdf", "samples/01_valid_digital");
  const ocrItemsRes = await api("POST", "/api/pos/parse-ocr-items", c1, {
    storagePath: s7.storagePath,
    originalFilename: s7.originalFilename,
    pages: [
      [
        { str: "PO Number : PO-OCR-BOX-1", x: 50, y: 700, width: 140, height: 12 },
        { str: "PO Date : 20-11-2026", x: 420, y: 700, width: 120, height: 12 },
        { str: "Vendor : Boxed Test Vendor", x: 50, y: 680, width: 140, height: 12 },
        { str: "SKU", x: 50, y: 620, width: 25, height: 10 },
        { str: "Description", x: 112, y: 620, width: 65, height: 10 },
        { str: "Qty", x: 352, y: 620, width: 25, height: 10 },
        { str: "Unit Price", x: 404, y: 620, width: 50, height: 10 },
        { str: "Amount", x: 509, y: 620, width: 40, height: 10 },
        { str: "TS-1", x: 50, y: 595, width: 35, height: 10 },
        { str: "Test Item", x: 112, y: 595, width: 60, height: 10 },
        { str: "10", x: 353, y: 595, width: 20, height: 10 },
        { str: "100.00", x: 410, y: 595, width: 40, height: 10 },
        { str: "1,000.00", x: 505, y: 595, width: 45, height: 10 },
        { str: "PO TOTAL :", x: 310, y: 550, width: 65, height: 12 },
        { str: "1,000.00", x: 505, y: 550, width: 45, height: 12 },
      ],
    ],
  });
  assert.equal(ocrItemsRes.status, 200);
  assert.equal(ocrItemsRes.json.extractionMethod, "ocr_tesseract");
  console.log("✓ Tier-2 /api/pos/parse-ocr-items works -> ocr_tesseract");

  // 22. Tier-3 Gemini AI OCR on sample_4_garbled.pdf (when enabled in env)
  if (ocrCfg.json.aiOcrEnabled === true) {
    const aiRes = await api("POST", "/api/pos/ocr-ai", c1, {
      storagePath: s4.storagePath,
      originalFilename: s4.originalFilename,
    });
    assert.equal(aiRes.status, 200, `Gemini OCR failed: ${JSON.stringify(aiRes.json)}`);
    assert.equal(aiRes.json.extractionMethod, "ocr_gemini");
    assert.equal(aiRes.json.poNumber, "PO-2026-005");
    assert.equal(aiRes.json.documentTotalPaise, 19140000);
    console.log("✓ Tier-3 Gemini AI OCR extracted sample_4_garbled.pdf -> PO-2026-005 (₹1,91,400.00)");
  } else {
    const aiDisabled = await api("POST", "/api/pos/ocr-ai", c1, {
      storagePath: s4.storagePath,
      originalFilename: s4.originalFilename,
    });
    assert.equal(aiDisabled.status, 403);
    console.log("✓ Tier-3 Gemini AI OCR disabled by Superadmin -> 403");
  }

  // 23. PDF replacement during DRAFT edit + append-only version history (v1, v2)
  const s8 = await uploadAndParseSample(c1, "sample_8_multipage.pdf", "samples/01_valid_digital");
  const replacePatch = await api("PATCH", `/api/pos/${createMis.json.id}`, c1, {
    poNumber: mismatchPoNum,
    poDate: s8.poDateIso,
    vendorName: s8.vendorName,
    documentTotal: Number(s8.documentTotalPaise) / 100,
    pdfStoragePath: s8.storagePath,
    pdfOriginalName: s8.originalFilename,
    extractionMethod: s8.extractionMethod,
    lineItems: (s8.lineItems as Array<Record<string, unknown>>).map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPrice: Number(l.unitPricePaise) / 100,
      lineTotal: Number(l.lineTotalPaise) / 100,
    })),
  });
  assert.equal(replacePatch.status, 200, `Replace PDF patch failed: ${JSON.stringify(replacePatch.json)}`);
  const detailAfterReplace = await api("GET", `/api/pos/${createMis.json.id}`, c1);
  assert.equal(detailAfterReplace.status, 200);
  const versions = detailAfterReplace.json.documentVersions as Array<{ id: string; versionNumber: number }>;
  assert.equal(versions.length, 2);
  assert.equal(versions[0].versionNumber, 1);
  assert.equal(versions[1].versionNumber, 2);
  const v1PdfRes = await api("GET", `/api/pos/${createMis.json.id}/pdf?versionId=${versions[0].id}&mode=json`, c1);
  assert.equal(v1PdfRes.status, 200);
  console.log("✓ PDF replacement recorded v1 & v2 in po_document_versions and serves historical PDF");

  console.log("\nALL ADVERSARIAL CHECKS PASSED!");
}

main().catch((err) => {
  console.error("Verification failed:", err);
  process.exit(1);
});
