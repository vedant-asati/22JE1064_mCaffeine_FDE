import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { appSettings } from "@/db/schema";
import { getOptionalEnv } from "@/lib/env";

const AI_OCR_KEY = "ai_ocr_enabled";

export interface OcrGovernanceStatus {
  aiOcrEnabled: boolean;
  geminiConfigured: boolean;
  envOverride: "forced_off" | "forced_on" | "none";
}

export async function getOcrGovernanceStatus(): Promise<OcrGovernanceStatus> {
  const geminiConfigured = Boolean(getOptionalEnv("GEMINI_API_KEY"));
  const envVal = getOptionalEnv("AI_OCR_ENABLED").toLowerCase();

  if (envVal === "false" || envVal === "0") {
    return { aiOcrEnabled: false, geminiConfigured, envOverride: "forced_off" };
  }
  if (envVal === "true" || envVal === "1") {
    return {
      aiOcrEnabled: geminiConfigured,
      geminiConfigured,
      envOverride: "forced_on",
    };
  }

  const db = getDb();
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, AI_OCR_KEY))
    .limit(1);

  if (row) {
    return {
      aiOcrEnabled: geminiConfigured && row.value === "true",
      geminiConfigured,
      envOverride: "none",
    };
  }

  // Default ON when GEMINI_API_KEY is configured unless disabled by Superadmin
  return {
    aiOcrEnabled: geminiConfigured,
    geminiConfigured,
    envOverride: "none",
  };
}

export async function setAiOcrEnabled(
  enabled: boolean,
  adminUserId: string
): Promise<OcrGovernanceStatus> {
  const db = getDb();
  await db
    .insert(appSettings)
    .values({
      key: AI_OCR_KEY,
      value: enabled ? "true" : "false",
      updatedBy: adminUserId,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: {
        value: enabled ? "true" : "false",
        updatedBy: adminUserId,
        updatedAt: new Date(),
      },
    });

  return getOcrGovernanceStatus();
}
