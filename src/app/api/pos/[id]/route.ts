import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, hasRole } from "@/lib/auth";
import {
  apiError,
  getRequestId,
  handleUnexpectedError,
  logEvent,
} from "@/lib/logger";
import {
  getPurchaseOrderDetailForUser,
  updatePurchaseOrderForUser,
} from "@/lib/po-service";

const lineItemSchema = z.object({
  sku: z.string(),
  description: z.string(),
  quantity: z.union([z.number(), z.string()]),
  unitPrice: z.union([z.number(), z.string()]),
  lineTotal: z.union([z.number(), z.string()]),
});

const patchPoSchema = z.object({
  poNumber: z.string(),
  poDate: z.string(),
  vendorName: z.string(),
  documentTotal: z.union([z.number(), z.string()]),
  lineItems: z.array(lineItemSchema).default([]),
});

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");

    const { id } = await context.params;
    const result = await getPurchaseOrderDetailForUser(id, user);
    if (!result.ok) {
      return apiError(result.status, result.error);
    }
    return NextResponse.json(result.data);
  } catch (err) {
    return handleUnexpectedError(err, "GET /api/pos/[id]", requestId);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const requestId = getRequestId(req);
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return apiError(401, "Authentication required.");
    if (!hasRole(user, "CREATOR")) {
      return apiError(403, "Only Creators can edit Purchase Orders.");
    }

    const body = await req.json().catch(() => null);
    const parsed = patchPoSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(400, "Invalid Purchase Order update payload.", {
        issues: parsed.error.flatten(),
      });
    }

    const { id } = await context.params;
    const result = await updatePurchaseOrderForUser(id, user, parsed.data);
    if (!result.ok) {
      return apiError(result.status, result.error, { details: result.details });
    }

    logEvent("info", "Purchase Order updated", {
      route: "PATCH /api/pos/[id]",
      requestId,
      poId: id,
      userId: user.id,
    });

    return NextResponse.json(result.data);
  } catch (err) {
    return handleUnexpectedError(err, "PATCH /api/pos/[id]", requestId);
  }
}
