import "dotenv/config";
import { configureBucketCors, getBucketName } from "../src/lib/storage";

async function main() {
  const bucket = getBucketName();
  await configureBucketCors(["*"]);
  console.log(`Configured CORS on private bucket "${bucket}" successfully.`);
}

main().catch((err) => {
  console.error("Failed to configure bucket CORS:", err);
  process.exit(1);
});
