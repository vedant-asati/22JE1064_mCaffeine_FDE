import { createHash } from "crypto";
import {
  GetObjectCommand,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getOptionalAnyEnv, getOptionalEnv, requireAnyEnv } from "@/lib/env";

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB

export class StorageNotFoundError extends Error {
  constructor(message = "Uploaded PDF was not found in storage.") {
    super(message);
    this.name = "StorageNotFoundError";
  }
}

export class StorageSizeLimitError extends Error {
  constructor(message = "Uploaded PDF is empty or exceeds the 5 MB limit.") {
    super(message);
    this.name = "StorageSizeLimitError";
  }
}

let cachedS3: S3Client | null = null;

function inferRegionFromEndpoint(endpoint: string): string {
  // e.g. https://br-xxx.storage.c-2.ap-southeast-1.aws.neon.tech -> ap-southeast-1
  const match = endpoint.match(/\.([a-z]{2}-[a-z]+-\d)\.aws\./i);
  if (match) return match[1];
  return "ap-southeast-1";
}

export function getBucketName(): string {
  return getOptionalEnv("S3_BUCKET", "uploads");
}

function getS3Client(): S3Client {
  if (!cachedS3) {
    const endpoint = requireAnyEnv(["AWS_ENDPOINT_URL_S3", "S3_ENDPOINT"]);
    const region =
      getOptionalAnyEnv(["AWS_REGION", "S3_REGION"]) ||
      inferRegionFromEndpoint(endpoint);
    cachedS3 = new S3Client({
      region,
      endpoint,
      credentials: {
        accessKeyId: requireAnyEnv(["AWS_ACCESS_KEY_ID", "S3_ACCESS_KEY_ID"]),
        secretAccessKey: requireAnyEnv([
          "AWS_SECRET_ACCESS_KEY",
          "S3_SECRET_ACCESS_KEY",
        ]),
      },
      forcePathStyle: true,
    });
  }
  return cachedS3;
}

export async function createSignedPdfUpload(
  storagePath: string
): Promise<{ signedUrl: string; token: string; path: string }> {
  const s3 = getS3Client();
  const bucket = getBucketName();

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: storagePath,
    ContentType: "application/pdf",
  });

  const signedUrl = await getSignedUrl(s3, command, { expiresIn: 600 });

  return {
    signedUrl,
    token: "",
    path: storagePath,
  };
}

export async function downloadPdfBytes(storagePath: string): Promise<Uint8Array> {
  const s3 = getS3Client();
  const bucket = getBucketName();
  let res;
  try {
    res = await s3.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: storagePath,
      })
    );
  } catch (err) {
    const errRec = err as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (
      errRec?.name === "NoSuchKey" ||
      errRec?.name === "NotFound" ||
      errRec?.$metadata?.httpStatusCode === 404
    ) {
      throw new StorageNotFoundError();
    }
    throw err;
  }

  if (
    typeof res.ContentLength === "number" &&
    (res.ContentLength <= 0 || res.ContentLength > MAX_PDF_BYTES)
  ) {
    (res.Body as { destroy?: () => void } | undefined)?.destroy?.();
    throw new StorageSizeLimitError();
  }

  if (!res.Body) {
    throw new Error("Object storage returned an empty body.");
  }

  return res.Body.transformToByteArray();
}

export async function uploadPdfBuffer(
  storagePath: string,
  buffer: Uint8Array
): Promise<void> {
  const s3 = getS3Client();
  const bucket = getBucketName();
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: storagePath,
      Body: buffer,
      ContentType: "application/pdf",
    })
  );
}

export async function createSignedPdfDownloadUrl(
  storagePath: string,
  expiresInSeconds = 60
): Promise<string> {
  const s3 = getS3Client();
  const bucket = getBucketName();
  const command = new GetObjectCommand({
    Bucket: bucket,
    Key: storagePath,
    ResponseContentType: "application/pdf",
    ResponseContentDisposition: "inline",
  });

  return getSignedUrl(s3, command, { expiresIn: expiresInSeconds });
}

export function computeSha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function configureBucketCors(allowedOrigins = ["*"]): Promise<void> {
  const s3 = getS3Client();
  const bucket = getBucketName();
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: allowedOrigins,
            AllowedMethods: ["PUT", "GET", "HEAD"],
            AllowedHeaders: ["*"],
            ExposeHeaders: ["ETag"],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    })
  );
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

const UUID_SEG = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export function isOwnedStoragePath(storagePath: string, userId: string): boolean {
  if (!storagePath || storagePath.includes("..")) return false;
  const escapedUser = userId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^pos/${escapedUser}/${UUID_SEG}\\.pdf$`, "i");
  return pattern.test(storagePath);
}

export async function fetchValidatedCreatorPdf(
  storagePath: string,
  userId: string
): Promise<
  | { ok: true; bytes: Uint8Array; sha256: string }
  | { ok: false; status: number; error: string }
> {
  if (!isOwnedStoragePath(storagePath, userId)) {
    return { ok: false, status: 403, error: "Unauthorized storage object path." };
  }

  let bytes: Uint8Array;
  try {
    bytes = await downloadPdfBytes(storagePath);
  } catch (err) {
    if (err instanceof StorageNotFoundError || err instanceof StorageSizeLimitError) {
      return { ok: false, status: 400, error: err.message };
    }
    throw err;
  }

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PDF_BYTES) {
    return {
      ok: false,
      status: 400,
      error: "Uploaded PDF is empty or exceeds the 5 MB limit.",
    };
  }
  if (!isValidPdfMagicHeader(bytes)) {
    return {
      ok: false,
      status: 400,
      error: "Uploaded file is not a valid PDF document.",
    };
  }

  return { ok: true, bytes, sha256: computeSha256Hex(bytes) };
}
