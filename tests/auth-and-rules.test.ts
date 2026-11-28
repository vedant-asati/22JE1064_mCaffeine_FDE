import { describe, expect, it } from "vitest";
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/auth";
import { normalizeLineItems } from "@/lib/po-service";
import { isValidPdfMagicHeader } from "@/lib/storage";

describe("auth helpers", () => {
  it("hashes and verifies passwords with bcrypt", async () => {
    const hash = await hashPassword("SecretPass#1");
    expect(hash.startsWith("$2")).toBe(true);
    expect(await verifyPassword("SecretPass#1", hash)).toBe(true);
    expect(await verifyPassword("WrongPass", hash)).toBe(false);
  });

  it("signs and verifies JWT session tokens", async () => {
    process.env.AUTH_JWT_SECRET = "test-secret-key-for-unit-tests-only-123456";
    const token = await signSessionToken({
      id: "11111111-1111-1111-1111-111111111111",
      username: "lead1",
      email: "lead1@pepbrands.in",
      displayName: "Lead One",
      roles: ["CREATOR", "APPROVER"],
    });
    const decoded = await verifySessionToken(token);
    expect(decoded).not.toBeNull();
    expect(decoded?.username).toBe("lead1");
    expect(decoded?.roles).toEqual(["CREATOR", "APPROVER"]);
    expect(await verifySessionToken(token + "tampered")).toBeNull();
  });
});

describe("storage and line normalization guards", () => {
  it("validates %PDF- magic bytes", () => {
    expect(isValidPdfMagicHeader(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe(true);
    expect(isValidPdfMagicHeader(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBe(false);
  });

  it("rejects non-positive quantities or unit prices in normalizeLineItems", () => {
    const badQty = normalizeLineItems([
      { sku: "MC-001", description: "Body Wash", quantity: 0, unitPrice: "100", lineTotal: "0" },
    ]);
    expect(badQty.ok).toBe(false);

    const badPrice = normalizeLineItems([
      { sku: "MC-001", description: "Body Wash", quantity: 10, unitPrice: "-5", lineTotal: "0" },
    ]);
    expect(badPrice.ok).toBe(false);

    const good = normalizeLineItems([
      {
        sku: "MC-001",
        description: "Body Wash",
        quantity: "500",
        unitPrice: "₹120.00",
        lineTotal: "₹60,000.00",
      },
    ]);
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.data[0].unitPricePaise).toBe(12000);
      expect(good.data[0].lineTotalPaise).toBe(6000000);
    }
  });
});
