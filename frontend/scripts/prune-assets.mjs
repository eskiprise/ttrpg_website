#!/usr/bin/env node
// Deletes old build files from a site's S3 bucket. Run by the deploy workflow after the
// upload (see .github/workflows/deploy-frontend.yml).
//
// Every deploy adds dist/assets/* under hashed names and, on purpose, never deletes the
// previous ones: a visitor with the site already open still loads its lazy chunks (admin,
// Mini App) by their old names. So the bucket only grows. This removes a file when ALL of:
//   - it is under assets/,
//   - it is not part of the build that was just uploaded, and
//   - it hasn't been written for N days (default 30) — long past any open tab.
// The upload re-writes every file of the current build on each deploy, so "not written for
// N days" and "not in the current build" go together.
//
// Dry run unless --apply.
//
//   node scripts/prune-assets.mjs <bucket> [--days 30] [--apply]
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MS_PER_DAY = 86_400_000;
const PREFIX = "assets/";

/**
 * The keys to delete. `remote` is what the bucket lists ({ Key, LastModified }), `current`
 * the file names in this build's dist/assets.
 */
export function staleAssetKeys({ remote, current, now, maxAgeDays }) {
  const cutoff = now.getTime() - maxAgeDays * MS_PER_DAY;
  return remote
    .filter(({ Key }) => Key.startsWith(PREFIX) && Key.length > PREFIX.length)
    .filter(({ Key }) => !current.has(Key.slice(PREFIX.length)))
    .filter(({ LastModified }) => new Date(LastModified).getTime() < cutoff)
    .map(({ Key }) => Key);
}

/**
 * Refuses to go on when the numbers look like a mistake rather than housekeeping: an empty
 * local build would make every file look old, and a prune that would remove nearly
 * everything is not a prune.
 */
export function assertSane({ current, remoteAssetCount, staleCount }) {
  if (current.size === 0) throw new Error("dist/assets is empty — refusing to delete anything");
  if (remoteAssetCount > 10 && staleCount > remoteAssetCount * 0.9) {
    throw new Error(`would delete ${staleCount} of ${remoteAssetCount} files — that is not housekeeping, refusing`);
  }
}

async function main(argv) {
  const bucket = argv.find((arg) => !arg.startsWith("--"));
  if (!bucket) throw new Error("usage: prune-assets.mjs <bucket> [--days 30] [--apply]");
  const apply = argv.includes("--apply");
  const daysIndex = argv.indexOf("--days");
  const maxAgeDays = daysIndex === -1 ? 30 : Number(argv[daysIndex + 1]);
  if (!Number.isFinite(maxAgeDays) || maxAgeDays < 1) throw new Error("--days must be a number of days, 1 or more");

  const { DeleteObjectsCommand, ListObjectsV2Command, S3Client } = await import("@aws-sdk/client-s3");
  const s3 = new S3Client({ region: process.env.AWS_REGION ?? "eu-west-2" });

  const distAssets = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "assets");
  const current = new Set(readdirSync(distAssets));

  const remote = [];
  let token;
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: PREFIX, ContinuationToken: token }));
    remote.push(...(page.Contents ?? []));
    token = page.NextContinuationToken;
  } while (token);

  const stale = staleAssetKeys({ remote, current, now: new Date(), maxAgeDays });
  assertSane({ current, remoteAssetCount: remote.length, staleCount: stale.length });

  console.log(
    `[prune-assets] ${bucket}: ${remote.length} files under assets/, ${current.size} in this build, ` +
      `${stale.length} not in it and untouched for ${maxAgeDays}+ days`
  );
  if (!apply) {
    for (const key of stale) console.log(`  would delete ${key}`);
    console.log("[prune-assets] dry run — add --apply to delete");
    return;
  }
  for (let i = 0; i < stale.length; i += 1000) {
    const batch = stale.slice(i, i + 1000).map((Key) => ({ Key }));
    await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: batch, Quiet: true } }));
  }
  console.log(`[prune-assets] deleted ${stale.length} files`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`[prune-assets] ${error.message}`);
    process.exit(1);
  });
}
