import { and, asc, desc, eq, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  poActionHistory,
  poDocumentVersions,
  poLineItems,
  purchaseOrders,
  users,
  type ExtractionMethod,
  type PoStatus,
} from "@/db/schema";
import { hasRole, type AuthUser } from "@/lib/auth";
import { isOwnedStoragePath } from "@/lib/storage";
import {
  parseCurrencyToPaise,
  parsePoDateToIso,
  parseQuantityMilli,
  validatePoChecks,
  type PoCheckResult,
} from "@/lib/money-and-dates";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(id: string): boolean {
  return UUID_REGEX.test(id);
}

export interface PoLineInput {
  sku: string;
  description: string;
  quantity: number | string;
  unitPrice: number | string;
  lineTotal: number | string;
}

export interface NormalizedPoLine {
  sku: string;
  description: string;
  quantityStr: string;
  unitPricePaise: number;
  lineTotalPaise: number;
}

export interface PoWriteInput {
  poNumber: string;
  poDate: string;
  vendorName: string;
  documentTotal: number | string;
  extractionMethod?: ExtractionMethod;
  pdfStoragePath?: string;
  pdfOriginalName?: string;
  pdfSha256?: string;
  lineItems: PoLineInput[];
}

export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; details?: unknown };

export function normalizeLineItems(lines: PoLineInput[]): ServiceResult<NormalizedPoLine[]> {
  const normalized: NormalizedPoLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sku = line.sku.trim();
    const description = line.description.trim();
    const qtyMilli = parseQuantityMilli(line.quantity);
    const unitPricePaise = parseCurrencyToPaise(line.unitPrice);
    const lineTotalPaise = parseCurrencyToPaise(line.lineTotal);

    if (!sku) {
      return { ok: false, status: 400, error: `Line ${i + 1}: SKU is required.` };
    }
    if (!description) {
      return { ok: false, status: 400, error: `Line ${i + 1}: Description is required.` };
    }
    if (qtyMilli === null || qtyMilli <= 0) {
      return { ok: false, status: 400, error: `Line ${i + 1}: Quantity must be positive.` };
    }
    if (unitPricePaise === null || unitPricePaise <= 0) {
      return { ok: false, status: 400, error: `Line ${i + 1}: Unit price must be positive.` };
    }
    if (lineTotalPaise === null || lineTotalPaise < 0) {
      return { ok: false, status: 400, error: `Line ${i + 1}: Line total must be non-negative.` };
    }

    const quantityStr = (qtyMilli / 1000).toFixed(3).replace(/\.?0+$/, "");
    normalized.push({
      sku,
      description,
      quantityStr,
      unitPricePaise,
      lineTotalPaise,
    });
  }
  return { ok: true, data: normalized };
}

export async function resolveOwnedExcludePoId(
  userId: string,
  excludePoId?: string
): Promise<string | undefined> {
  if (!excludePoId || !isValidUuid(excludePoId)) return undefined;
  const db = getDb();
  const [owned] = await db
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, excludePoId), eq(purchaseOrders.creatorId, userId)))
    .limit(1);
  return owned?.id;
}

export async function checkDuplicatePoNumber(
  poNumber: string,
  excludePoId?: string
): Promise<boolean> {
  const normalized = poNumber.trim();
  if (!normalized) return false;

  const db = getDb();
  const baseCondition = sql`UPPER(TRIM(${purchaseOrders.poNumber})) = UPPER(TRIM(${normalized}))`;
  const whereClause = excludePoId
    ? and(baseCondition, ne(purchaseOrders.id, excludePoId))
    : baseCondition;

  const [existing] = await db
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(whereClause)
    .limit(1);

  return Boolean(existing);
}

export async function checkDuplicatePdfHash(
  sha256: string,
  excludePoId?: string
): Promise<boolean> {
  const normalized = sha256.trim().toLowerCase();
  if (!normalized) return false;

  const db = getDb();
  const baseCondition = eq(purchaseOrders.pdfSha256, normalized);
  const whereClause = excludePoId
    ? and(baseCondition, ne(purchaseOrders.id, excludePoId))
    : baseCondition;

  const [existing] = await db
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(whereClause)
    .limit(1);

  return Boolean(existing);
}

function getUniqueViolationField(err: unknown): "sha256" | "po_number" | null {
  if (!err || typeof err !== "object") return null;
  const record = err as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  const code = record.code ?? record.cause?.code;
  if (code !== "23505") return null;
  const constraint = record.constraint ?? record.cause?.constraint ?? "";
  if (constraint.includes("pdf_sha256")) return "sha256";
  return "po_number";
}

function getCreationRemark(method?: ExtractionMethod): string {
  switch (method) {
    case "text_layer":
      return "Draft created from PDF text extraction";
    case "ocr_tesseract":
      return "Draft created via local OCR (Tesseract)";
    case "ocr_gemini":
      return "Draft created via AI OCR (Gemini)";
    default:
      return "Draft created via manual entry";
  }
}

export async function listPurchaseOrdersForUser(user: AuthUser) {
  const db = getDb();
  const isCreator = hasRole(user, "CREATOR");
  const isApprover = hasRole(user, "APPROVER");

  let whereCondition;
  if (isCreator && isApprover) {
    whereCondition = or(
      eq(purchaseOrders.creatorId, user.id),
      ne(purchaseOrders.status, "DRAFT")
    );
  } else if (isApprover) {
    whereCondition = ne(purchaseOrders.status, "DRAFT");
  } else {
    whereCondition = eq(purchaseOrders.creatorId, user.id);
  }

  return db
    .select({
      id: purchaseOrders.id,
      poNumber: purchaseOrders.poNumber,
      poDate: purchaseOrders.poDate,
      vendorName: purchaseOrders.vendorName,
      documentTotalPaise: purchaseOrders.documentTotalPaise,
      calculatedTotalPaise: purchaseOrders.calculatedTotalPaise,
      totalsMatch: purchaseOrders.totalsMatch,
      extractionMethod: purchaseOrders.extractionMethod,
      status: purchaseOrders.status,
      creatorId: purchaseOrders.creatorId,
      creatorUsername: users.username,
      creatorDisplayName: users.displayName,
      pdfOriginalName: purchaseOrders.pdfOriginalName,
      rejectionReason: purchaseOrders.rejectionReason,
      createdAt: purchaseOrders.createdAt,
      updatedAt: purchaseOrders.updatedAt,
    })
    .from(purchaseOrders)
    .innerJoin(users, eq(purchaseOrders.creatorId, users.id))
    .where(whereCondition)
    .orderBy(desc(purchaseOrders.updatedAt));
}

export async function getPurchaseOrderDetailForUser(
  poId: string,
  user: AuthUser
): Promise<
  ServiceResult<{
    po: {
      id: string;
      poNumber: string;
      poDate: string;
      vendorName: string;
      documentTotalPaise: number;
      calculatedTotalPaise: number;
      totalsMatch: boolean | null;
      extractionMethod: string;
      status: PoStatus;
      creatorId: string;
      creatorUsername: string;
      creatorDisplayName: string;
      pdfStoragePath: string;
      pdfOriginalName: string;
      rejectionReason: string | null;
      createdAt: Date;
      updatedAt: Date;
    };
    lineItems: Array<{
      id: string;
      lineOrder: number;
      sku: string;
      description: string;
      quantity: string;
      unitPricePaise: number;
      lineTotalPaise: number;
    }>;
    documentVersions: Array<{
      id: string;
      versionNumber: number;
      pdfStoragePath: string;
      pdfOriginalName: string;
      pdfSha256: string;
      uploadedByUsername: string;
      note: string | null;
      createdAt: Date;
    }>;
    history: Array<{
      id: string;
      actorId: string;
      actorUsername: string;
      action: string;
      fromStatus: string | null;
      toStatus: string;
      remark: string | null;
      createdAt: Date;
    }>;
    checks: PoCheckResult;
  }>
> {
  if (!isValidUuid(poId)) {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }

  const db = getDb();
  const [po] = await db
    .select({
      id: purchaseOrders.id,
      poNumber: purchaseOrders.poNumber,
      poDate: purchaseOrders.poDate,
      vendorName: purchaseOrders.vendorName,
      documentTotalPaise: purchaseOrders.documentTotalPaise,
      calculatedTotalPaise: purchaseOrders.calculatedTotalPaise,
      totalsMatch: purchaseOrders.totalsMatch,
      extractionMethod: purchaseOrders.extractionMethod,
      status: purchaseOrders.status,
      creatorId: purchaseOrders.creatorId,
      creatorUsername: users.username,
      creatorDisplayName: users.displayName,
      pdfStoragePath: purchaseOrders.pdfStoragePath,
      pdfOriginalName: purchaseOrders.pdfOriginalName,
      rejectionReason: purchaseOrders.rejectionReason,
      createdAt: purchaseOrders.createdAt,
      updatedAt: purchaseOrders.updatedAt,
    })
    .from(purchaseOrders)
    .innerJoin(users, eq(purchaseOrders.creatorId, users.id))
    .where(eq(purchaseOrders.id, poId))
    .limit(1);

  if (!po) {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }

  const isOwner = po.creatorId === user.id;
  const isApprover = hasRole(user, "APPROVER");

  if (!isOwner && (!isApprover || po.status === "DRAFT")) {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }

  const [lineItems, documentVersions, history] = await Promise.all([
    db
      .select({
        id: poLineItems.id,
        lineOrder: poLineItems.lineOrder,
        sku: poLineItems.sku,
        description: poLineItems.description,
        quantity: poLineItems.quantity,
        unitPricePaise: poLineItems.unitPricePaise,
        lineTotalPaise: poLineItems.lineTotalPaise,
      })
      .from(poLineItems)
      .where(eq(poLineItems.poId, po.id))
      .orderBy(asc(poLineItems.lineOrder)),
    db
      .select({
        id: poDocumentVersions.id,
        versionNumber: poDocumentVersions.versionNumber,
        pdfStoragePath: poDocumentVersions.pdfStoragePath,
        pdfOriginalName: poDocumentVersions.pdfOriginalName,
        pdfSha256: poDocumentVersions.pdfSha256,
        uploadedByUsername: poDocumentVersions.uploadedByUsername,
        note: poDocumentVersions.note,
        createdAt: poDocumentVersions.createdAt,
      })
      .from(poDocumentVersions)
      .where(eq(poDocumentVersions.poId, po.id))
      .orderBy(asc(poDocumentVersions.versionNumber)),
    db
      .select({
        id: poActionHistory.id,
        actorId: poActionHistory.actorId,
        actorUsername: poActionHistory.actorUsername,
        action: poActionHistory.action,
        fromStatus: poActionHistory.fromStatus,
        toStatus: poActionHistory.toStatus,
        remark: poActionHistory.remark,
        createdAt: poActionHistory.createdAt,
      })
      .from(poActionHistory)
      .where(eq(poActionHistory.poId, po.id))
      .orderBy(asc(poActionHistory.createdAt)),
  ]);

  const checks = validatePoChecks({
    poNumber: po.poNumber,
    poDateIso: po.poDate,
    vendorName: po.vendorName,
    documentTotalPaise: po.documentTotalPaise,
    lineItems: lineItems.map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
      lineTotalPaise: l.lineTotalPaise,
    })),
  });

  return {
    ok: true,
    data: {
      po: { ...po, status: po.status as PoStatus },
      lineItems,
      documentVersions,
      history,
      checks,
    },
  };
}

export async function createPurchaseOrderForUser(
  user: AuthUser,
  input: PoWriteInput
): Promise<ServiceResult<{ id: string }>> {
  if (!hasRole(user, "CREATOR")) {
    return { ok: false, status: 403, error: "Only Creators can create Purchase Orders." };
  }

  const poNumber = input.poNumber.trim();
  const poDateIso = parsePoDateToIso(input.poDate);
  const vendorName = input.vendorName.trim();
  const documentTotalPaise = parseCurrencyToPaise(input.documentTotal);

  if (!poNumber) {
    return { ok: false, status: 400, error: "PO number is required." };
  }
  if (!poDateIso) {
    return { ok: false, status: 400, error: "Valid PO date is required." };
  }
  if (!vendorName) {
    return { ok: false, status: 400, error: "Vendor name is required." };
  }
  if (documentTotalPaise === null || documentTotalPaise <= 0) {
    return { ok: false, status: 400, error: "PO total must be a positive amount." };
  }
  if (!input.pdfStoragePath || !isOwnedStoragePath(input.pdfStoragePath, user.id)) {
    return { ok: false, status: 400, error: "Valid uploaded PDF reference is required." };
  }
  if (!input.pdfOriginalName?.trim()) {
    return { ok: false, status: 400, error: "Original PDF filename is required." };
  }

  const normLines = normalizeLineItems(input.lineItems);
  if (!normLines.ok) return normLines;

  const isDup = await checkDuplicatePoNumber(poNumber);
  if (isDup) {
    return {
      ok: false,
      status: 409,
      error: `PO number ${poNumber} already exists in the system.`,
    };
  }

  if (input.pdfSha256) {
    const isDupFile = await checkDuplicatePdfHash(input.pdfSha256);
    if (isDupFile) {
      return {
        ok: false,
        status: 409,
        error:
          "An identical PDF file (matching SHA-256 content hash) has already been uploaded.",
      };
    }
  }

  const checks = validatePoChecks({
    poNumber,
    poDateIso,
    vendorName,
    documentTotalPaise,
    lineItems: normLines.data.map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantityStr,
      unitPricePaise: l.unitPricePaise,
      lineTotalPaise: l.lineTotalPaise,
    })),
  });

  const db = getDb();
  try {
    const createdId = await db.transaction(async (tx) => {
      const shaNorm = input.pdfSha256?.trim().toLowerCase() ?? null;
      const [inserted] = await tx
        .insert(purchaseOrders)
        .values({
          poNumber,
          poDate: poDateIso,
          vendorName,
          documentTotalPaise,
          calculatedTotalPaise: checks.calculatedTotalPaise,
          totalsMatch: checks.totalsMatch,
          extractionMethod: input.extractionMethod ?? "manual",
          status: "DRAFT",
          creatorId: user.id,
          pdfStoragePath: input.pdfStoragePath!,
          pdfOriginalName: input.pdfOriginalName!.trim(),
          pdfSha256: shaNorm,
        })
        .returning({ id: purchaseOrders.id });

      if (normLines.data.length > 0) {
        await tx.insert(poLineItems).values(
          normLines.data.map((line, index) => ({
            poId: inserted.id,
            lineOrder: index + 1,
            sku: line.sku,
            description: line.description,
            quantity: line.quantityStr,
            unitPricePaise: line.unitPricePaise,
            lineTotalPaise: line.lineTotalPaise,
          }))
        );
      }

      if (shaNorm) {
        await tx.insert(poDocumentVersions).values({
          poId: inserted.id,
          versionNumber: 1,
          pdfStoragePath: input.pdfStoragePath!,
          pdfOriginalName: input.pdfOriginalName!.trim(),
          pdfSha256: shaNorm,
          uploadedById: user.id,
          uploadedByUsername: user.username,
          note: "Initial upload",
        });
      }

      await tx.insert(poActionHistory).values({
        poId: inserted.id,
        actorId: user.id,
        actorUsername: user.username,
        action: "CREATED",
        fromStatus: null,
        toStatus: "DRAFT",
        remark: getCreationRemark(input.extractionMethod),
      });

      return inserted.id;
    });

    return { ok: true, data: { id: createdId } };
  } catch (err) {
    const dupField = getUniqueViolationField(err);
    if (dupField === "sha256") {
      return {
        ok: false,
        status: 409,
        error:
          "An identical PDF file (matching SHA-256 content hash) has already been uploaded.",
      };
    }
    if (dupField === "po_number") {
      return {
        ok: false,
        status: 409,
        error: `PO number ${poNumber} already exists in the system.`,
      };
    }
    throw err;
  }
}

export async function updatePurchaseOrderForUser(
  poId: string,
  user: AuthUser,
  input: Partial<Pick<PoWriteInput, "pdfStoragePath" | "pdfOriginalName" | "pdfSha256" | "extractionMethod">> &
    Omit<PoWriteInput, "pdfStoragePath" | "pdfOriginalName" | "pdfSha256" | "extractionMethod">
): Promise<ServiceResult<{ id: string; checks: PoCheckResult }>> {
  if (!hasRole(user, "CREATOR")) {
    return { ok: false, status: 403, error: "Only Creators can edit Purchase Orders." };
  }
  if (!isValidUuid(poId)) {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }

  const db = getDb();
  const [existing] = await db
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, poId))
    .limit(1);

  if (!existing || existing.creatorId !== user.id) {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }
  if (existing.status !== "DRAFT" && existing.status !== "REJECTED") {
    return {
      ok: false,
      status: 409,
      error: `Cannot edit a Purchase Order while status is ${existing.status}.`,
    };
  }

  const poNumber = input.poNumber.trim();
  const poDateIso = parsePoDateToIso(input.poDate);
  const vendorName = input.vendorName.trim();
  const documentTotalPaise = parseCurrencyToPaise(input.documentTotal);

  if (!poNumber) {
    return { ok: false, status: 400, error: "PO number is required." };
  }
  if (!poDateIso) {
    return { ok: false, status: 400, error: "Valid PO date is required." };
  }
  if (!vendorName) {
    return { ok: false, status: 400, error: "Vendor name is required." };
  }
  if (documentTotalPaise === null || documentTotalPaise <= 0) {
    return { ok: false, status: 400, error: "PO total must be a positive amount." };
  }

  const normLines = normalizeLineItems(input.lineItems);
  if (!normLines.ok) return normLines;

  const isDup = await checkDuplicatePoNumber(poNumber, poId);
  if (isDup) {
    return {
      ok: false,
      status: 409,
      error: `PO number ${poNumber} already exists in the system.`,
    };
  }

  const replacingPdf =
    Boolean(input.pdfStoragePath) &&
    input.pdfStoragePath !== existing.pdfStoragePath;

  if (replacingPdf) {
    if (!isOwnedStoragePath(input.pdfStoragePath!, user.id)) {
      return { ok: false, status: 403, error: "Unauthorized storage object path." };
    }
    if (!input.pdfOriginalName?.trim() || !input.pdfSha256?.trim()) {
      return { ok: false, status: 400, error: "Replacement PDF metadata is required." };
    }
    const isDupFile = await checkDuplicatePdfHash(input.pdfSha256, poId);
    if (isDupFile) {
      return {
        ok: false,
        status: 409,
        error:
          "An identical PDF file (matching SHA-256 content hash) is already attached to another PO.",
      };
    }
  }

  const checks = validatePoChecks({
    poNumber,
    poDateIso,
    vendorName,
    documentTotalPaise,
    lineItems: normLines.data.map((l) => ({
      sku: l.sku,
      description: l.description,
      quantity: l.quantityStr,
      unitPricePaise: l.unitPricePaise,
      lineTotalPaise: l.lineTotalPaise,
    })),
  });

  try {
    const updatedOk = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select({
          id: purchaseOrders.id,
          status: purchaseOrders.status,
          creatorId: purchaseOrders.creatorId,
          pdfStoragePath: purchaseOrders.pdfStoragePath,
          pdfOriginalName: purchaseOrders.pdfOriginalName,
          pdfSha256: purchaseOrders.pdfSha256,
        })
        .from(purchaseOrders)
        .where(eq(purchaseOrders.id, poId))
        .for("update");

      if (
        !locked ||
        locked.creatorId !== user.id ||
        (locked.status !== "DRAFT" && locked.status !== "REJECTED")
      ) {
        return false;
      }

      const updateFields: Partial<typeof purchaseOrders.$inferInsert> = {
        poNumber,
        poDate: poDateIso,
        vendorName,
        documentTotalPaise,
        calculatedTotalPaise: checks.calculatedTotalPaise,
        totalsMatch: checks.totalsMatch,
        updatedAt: new Date(),
      };

      const actuallyReplacingPdf =
        Boolean(input.pdfStoragePath) &&
        input.pdfStoragePath !== locked.pdfStoragePath;

      if (actuallyReplacingPdf) {
        updateFields.pdfStoragePath = input.pdfStoragePath!;
        updateFields.pdfOriginalName = input.pdfOriginalName!.trim();
        updateFields.pdfSha256 = input.pdfSha256!.trim().toLowerCase();
        if (input.extractionMethod) {
          updateFields.extractionMethod = input.extractionMethod;
        }
      }

      await tx
        .update(purchaseOrders)
        .set(updateFields)
        .where(eq(purchaseOrders.id, poId));

      await tx.delete(poLineItems).where(eq(poLineItems.poId, poId));
      if (normLines.data.length > 0) {
        await tx.insert(poLineItems).values(
          normLines.data.map((line, index) => ({
            poId,
            lineOrder: index + 1,
            sku: line.sku,
            description: line.description,
            quantity: line.quantityStr,
            unitPricePaise: line.unitPricePaise,
            lineTotalPaise: line.lineTotalPaise,
          }))
        );
      }

      let historyRemark = "Updated PO details";
      if (actuallyReplacingPdf) {
        const existingVersions = await tx
          .select({ versionNumber: poDocumentVersions.versionNumber })
          .from(poDocumentVersions)
          .where(eq(poDocumentVersions.poId, poId))
          .orderBy(desc(poDocumentVersions.versionNumber))
          .limit(1);

        const nextVersion = (existingVersions[0]?.versionNumber ?? 0) + 1;

        // Backfill v1 if a legacy PO had no version row before this replacement
        if (existingVersions.length === 0 && locked.pdfSha256) {
          await tx.insert(poDocumentVersions).values({
            poId,
            versionNumber: 1,
            pdfStoragePath: locked.pdfStoragePath,
            pdfOriginalName: locked.pdfOriginalName,
            pdfSha256: locked.pdfSha256,
            uploadedById: locked.creatorId,
            uploadedByUsername: user.username,
            note: "Initial upload",
          });
        }

        const effectiveVersion =
          existingVersions.length === 0 && locked.pdfSha256 ? 2 : nextVersion;

        await tx.insert(poDocumentVersions).values({
          poId,
          versionNumber: effectiveVersion,
          pdfStoragePath: input.pdfStoragePath!,
          pdfOriginalName: input.pdfOriginalName!.trim(),
          pdfSha256: input.pdfSha256!.trim().toLowerCase(),
          uploadedById: user.id,
          uploadedByUsername: user.username,
          note: "Replaced PDF during edit",
        });

        historyRemark = `Replaced PDF (v${effectiveVersion}: ${input.pdfOriginalName!.trim()}) and updated PO details`;
      }

      await tx.insert(poActionHistory).values({
        poId,
        actorId: user.id,
        actorUsername: user.username,
        action: "EDITED",
        fromStatus: locked.status,
        toStatus: locked.status,
        remark: historyRemark,
      });

      return true;
    });

    if (!updatedOk) {
      return {
        ok: false,
        status: 409,
        error: "Purchase Order state changed concurrently; refresh and try again.",
      };
    }

    return { ok: true, data: { id: poId, checks } };
  } catch (err) {
    const dupField = getUniqueViolationField(err);
    if (dupField === "sha256") {
      return {
        ok: false,
        status: 409,
        error:
          "An identical PDF file (matching SHA-256 content hash) is already attached to another PO.",
      };
    }
    if (dupField === "po_number") {
      return {
        ok: false,
        status: 409,
        error: `PO number ${poNumber} already exists in the system.`,
      };
    }
    throw err;
  }
}

export async function submitPurchaseOrderForUser(
  poId: string,
  user: AuthUser
): Promise<ServiceResult<{ id: string; status: PoStatus }>> {
  if (!hasRole(user, "CREATOR")) {
    return { ok: false, status: 403, error: "Only Creators can submit Purchase Orders." };
  }
  if (!isValidUuid(poId)) {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }

  const db = getDb();
  const outcome = await db.transaction(async (tx) => {
    const [po] = await tx
      .select()
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, poId))
      .for("update");

    if (!po || po.creatorId !== user.id) {
      return { kind: "not_found" as const };
    }
    if (po.status !== "DRAFT" && po.status !== "REJECTED") {
      return { kind: "bad_status" as const, currentStatus: po.status };
    }

    const lines = await tx
      .select()
      .from(poLineItems)
      .where(eq(poLineItems.poId, poId))
      .orderBy(asc(poLineItems.lineOrder));

    const checks = validatePoChecks({
      poNumber: po.poNumber,
      poDateIso: po.poDate,
      vendorName: po.vendorName,
      documentTotalPaise: po.documentTotalPaise,
      lineItems: lines.map((l) => ({
        sku: l.sku,
        description: l.description,
        quantity: l.quantity,
        unitPricePaise: l.unitPricePaise,
        lineTotalPaise: l.lineTotalPaise,
      })),
    });

    if (!checks.validForSubmit) {
      return { kind: "validation_failed" as const, checks };
    }

    const [updated] = await tx
      .update(purchaseOrders)
      .set({
        status: "SUBMITTED",
        calculatedTotalPaise: checks.calculatedTotalPaise,
        totalsMatch: checks.totalsMatch,
        rejectionReason: null,
        updatedAt: new Date(),
      })
      .where(eq(purchaseOrders.id, poId))
      .returning({ id: purchaseOrders.id, status: purchaseOrders.status });

    await tx.insert(poActionHistory).values({
      poId,
      actorId: user.id,
      actorUsername: user.username,
      action: po.status === "REJECTED" ? "RESUBMITTED" : "SUBMITTED",
      fromStatus: po.status,
      toStatus: "SUBMITTED",
      remark:
        po.status === "REJECTED"
          ? "Fixed and resubmitted for approval"
          : "Submitted for approval",
    });

    return { kind: "updated" as const, id: updated.id };
  });

  if (outcome.kind === "not_found") {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }
  if (outcome.kind === "bad_status") {
    return {
      ok: false,
      status: 409,
      error: `Purchase Order cannot be submitted from status ${outcome.currentStatus}.`,
    };
  }
  if (outcome.kind === "validation_failed") {
    return {
      ok: false,
      status: 400,
      error:
        "Purchase Order failed validation checks. Fix highlighted fields before submitting.",
      details: outcome.checks,
    };
  }

  return { ok: true, data: { id: outcome.id, status: "SUBMITTED" } };
}

export async function decidePurchaseOrderForUser(params: {
  poId: string;
  user: AuthUser;
  decision: "APPROVE" | "REJECT";
  remark?: string;
}): Promise<ServiceResult<{ id: string; status: PoStatus }>> {
  const { poId, user, decision } = params;
  const remark = params.remark?.trim() ?? "";

  if (!hasRole(user, "APPROVER")) {
    return {
      ok: false,
      status: 403,
      error: "Only Approvers can approve or reject Purchase Orders.",
    };
  }
  if (!isValidUuid(poId)) {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }
  if (decision === "REJECT" && !remark) {
    return {
      ok: false,
      status: 400,
      error: "A non-empty rejection reason is required.",
    };
  }

  const targetStatus: PoStatus = decision === "APPROVE" ? "APPROVED" : "REJECTED";
  const db = getDb();

  const outcome = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(purchaseOrders)
      .set({
        status: targetStatus,
        rejectionReason: decision === "REJECT" ? remark : null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(purchaseOrders.id, poId),
          eq(purchaseOrders.status, "SUBMITTED"),
          ne(purchaseOrders.creatorId, user.id)
        )
      )
      .returning({ id: purchaseOrders.id, status: purchaseOrders.status });

    if (updated) {
      await tx.insert(poActionHistory).values({
        poId,
        actorId: user.id,
        actorUsername: user.username,
        action: decision === "APPROVE" ? "APPROVED" : "REJECTED",
        fromStatus: "SUBMITTED",
        toStatus: targetStatus,
        remark:
          remark ||
          (decision === "APPROVE" ? "Approved by Finance" : "Rejected by Finance"),
      });
      return { kind: "updated" as const, status: targetStatus };
    }

    const [existing] = await tx
      .select({
        id: purchaseOrders.id,
        creatorId: purchaseOrders.creatorId,
        status: purchaseOrders.status,
      })
      .from(purchaseOrders)
      .where(eq(purchaseOrders.id, poId))
      .limit(1);

    if (!existing) return { kind: "not_found" as const };
    if (existing.creatorId === user.id) return { kind: "self_action" as const };
    return { kind: "bad_status" as const, currentStatus: existing.status };
  });

  if (outcome.kind === "not_found") {
    return { ok: false, status: 404, error: "Purchase Order not found." };
  }
  if (outcome.kind === "self_action") {
    return {
      ok: false,
      status: 403,
      error: "You cannot approve or reject a Purchase Order you created.",
    };
  }
  if (outcome.kind === "bad_status") {
    return {
      ok: false,
      status: 409,
      error: `Only SUBMITTED Purchase Orders can be ${
        decision === "APPROVE" ? "approved" : "rejected"
      } (current status: ${outcome.currentStatus}).`,
    };
  }

  return { ok: true, data: { id: poId, status: outcome.status } };
}
