import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getOptionalEnv, requireEnv } from "@/lib/env";

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB

let cachedClient: SupabaseClient | null = null;

function getSupabaseAdmin(): SupabaseClient {
  if (!cachedClient) {
    cachedClient = createClient(
      requireEnv("SUPABASE_URL"),
      requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
      {
        auth: { persistSession: false, autoRefreshToken: false },
      }
    );
  }
  return cachedClient;
}

export function getBucketName(): string {
  return getOptionalEnv("SUPABASE_STORAGE_BUCKET", "po-documents");
}

export async function createSignedPdfUpload(
  storagePath: string
): Promise<{ signedUrl: string; token: string; path: string }> {
  const supabase = getSupabaseAdmin();
  const bucket = getBucketName();
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUploadUrl(storagePath);

  if (error || !data) {
    throw new Error(`Supabase createSignedUploadUrl failed: ${error?.message ?? "unknown"}`);
  }

  return {
    signedUrl: data.signedUrl,
    token: data.token,
    path: data.path,
  };
}

export async function downloadPdfBytes(storagePath: string): Promise<Uint8Array> {
  const supabase = getSupabaseAdmin();
  const bucket = getBucketName();
  const { data, error } = await supabase.storage.from(bucket).download(storagePath);

  if (error || !data) {
    throw new Error(`Supabase download failed: ${error?.message ?? "object not found"}`);
  }

  const arrayBuffer = await data.arrayBuffer();
  return new Uint8Array(arrayBuffer);
}

export async function uploadPdfBuffer(
  storagePath: string,
  buffer: Uint8Array
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const bucket = getBucketName();
  const { error } = await supabase.storage.from(bucket).upload(storagePath, buffer, {
    contentType: "application/pdf",
    upsert: false,
  });

  if (error) {
    throw new Error(`Supabase upload failed: ${error.message}`);
  }
}

export async function createSignedPdfDownloadUrl(
  storagePath: string,
  expiresInSeconds = 60
): Promise<string> {
  const supabase = getSupabaseAdmin();
  const bucket = getBucketName();
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error(`Supabase createSignedUrl failed: ${error?.message ?? "unknown"}`);
  }

  return data.signedUrl;
}

export function isValidPdfMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  // "%PDF-"
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}
