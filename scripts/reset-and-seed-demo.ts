import "dotenv/config";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "../src/db";
import {
  poActionHistory,
  poDocumentVersions,
  poLineItems,
  purchaseOrders,
  users,
} from "../src/db/schema";
import { parsePurchaseOrderPdf } from "../src/lib/pdf-parser";
import { computeSha256Hex, uploadPdfBuffer } from "../src/lib/storage";

async function main() {
  const db = getDb();

  // Clear existing POs so sample_1..4 remain free for evaluator uploads
  await db.delete(purchaseOrders);
  console.log("Cleared existing purchase_orders.");

  const allUsers = await db.select().from(users);
  const byName = new Map(allUsers.map((u) => [u.username, u]));
  const creator1 = byName.get("creator1");
  const creator2 = byName.get("creator2");
  const approver1 = byName.get("approver1");
  if (!creator1 || !creator2 || !approver1) {
    throw new Error("Run npm run db:seed before demo seed.");
  }

  const specs = [
    {
      file: "demo_101_approved.pdf",
      creator: creator1,
      status: "APPROVED" as const,
      rejectionReason: null,
      history: [
        { actor: creator1, action: "CREATED", from: null, to: "DRAFT", remark: "Draft created from PDF text extraction" },
        { actor: creator1, action: "SUBMITTED", from: "DRAFT", to: "SUBMITTED", remark: "Submitted for approval" },
        { actor: approver1, action: "APPROVED", from: "SUBMITTED", to: "APPROVED", remark: "Verified against aroma contract rates" },
      ],
    },
    {
      file: "demo_102_submitted.pdf",
      creator: creator2,
      status: "SUBMITTED" as const,
      rejectionReason: null,
      history: [
        { actor: creator2, action: "CREATED", from: null, to: "DRAFT", remark: "Draft created from PDF text extraction" },
        { actor: creator2, action: "SUBMITTED", from: "DRAFT", to: "SUBMITTED", remark: "Submitted for approval" },
      ],
    },
    {
      file: "demo_103_rejected.pdf",
      creator: creator1,
      status: "REJECTED" as const,
      rejectionReason: "Unit rate ₹22.00 exceeds approved Q4 rate card (₹19.50).",
      history: [
        { actor: creator1, action: "CREATED", from: null, to: "DRAFT", remark: "Draft created from PDF text extraction" },
        { actor: creator1, action: "SUBMITTED", from: "DRAFT", to: "SUBMITTED", remark: "Submitted for approval" },
        {
          actor: approver1,
          action: "REJECTED",
          from: "SUBMITTED",
          to: "REJECTED",
          remark: "Unit rate ₹22.00 exceeds approved Q4 rate card (₹19.50).",
        },
      ],
    },
  ];

  for (const spec of specs) {
    const filePath = path.resolve(process.cwd(), "samples/04_demo_seed", spec.file);
    const bytes = new Uint8Array(fs.readFileSync(filePath));
    const parsed = await parsePurchaseOrderPdf(bytes);
    const sha256 = computeSha256Hex(bytes);
    const storagePath = `pos/${spec.creator.id}/${randomUUID()}.pdf`;

    await uploadPdfBuffer(storagePath, bytes);

    const [po] = await db
      .insert(purchaseOrders)
      .values({
        poNumber: parsed.poNumber,
        poDate: parsed.poDateIso,
        vendorName: parsed.vendorName,
        documentTotalPaise: parsed.documentTotalPaise!,
        calculatedTotalPaise: parsed.checks.calculatedTotalPaise,
        totalsMatch: parsed.checks.totalsMatch,
        extractionMethod: parsed.extractionMethod,
        status: spec.status,
        creatorId: spec.creator.id,
        pdfStoragePath: storagePath,
        pdfOriginalName: spec.file,
        pdfSha256: sha256,
        rejectionReason: spec.rejectionReason,
      })
      .returning({ id: purchaseOrders.id });

    await db.insert(poLineItems).values(
      parsed.lineItems.map((l, idx) => ({
        poId: po.id,
        lineOrder: idx + 1,
        sku: l.sku,
        description: l.description,
        quantity: String(l.quantity),
        unitPricePaise: l.unitPricePaise,
        lineTotalPaise: l.lineTotalPaise,
      }))
    );

    await db.insert(poDocumentVersions).values({
      poId: po.id,
      versionNumber: 1,
      pdfStoragePath: storagePath,
      pdfOriginalName: spec.file,
      pdfSha256: sha256,
      uploadedById: spec.creator.id,
      uploadedByUsername: spec.creator.username,
      note: "Initial upload",
    });

    for (const h of spec.history) {
      await db.insert(poActionHistory).values({
        poId: po.id,
        actorId: h.actor.id,
        actorUsername: h.actor.username,
        action: h.action,
        fromStatus: h.from,
        toStatus: h.to,
        remark: h.remark,
      });
    }

    console.log(`Seeded ${parsed.poNumber} (${spec.status}) with matching PDF ${spec.file}`);
  }

  const remaining = await db.select({ poNumber: purchaseOrders.poNumber }).from(purchaseOrders);
  console.log("Demo POs ready:", remaining.map((r) => r.poNumber).join(", "));
  process.exit(0);
}

main().catch((err) => {
  console.error("Demo seed failed:", err);
  process.exit(1);
});
