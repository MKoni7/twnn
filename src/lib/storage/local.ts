import "server-only";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { assertSafeKey, type Bucket, type ObjectStorage } from "./types";

/** Reads one file from the local adapter's tree; null when it does not exist. Keys are validated like `put`. */
export async function readLocalFile(dir: string, bucket: Bucket, key: string): Promise<Buffer | null> {
  assertSafeKey(key);
  const base = resolve(/*turbopackIgnore: true*/ process.cwd(), dir, bucket);
  const full = resolve(base, key);
  if (!full.startsWith(base + sep)) throw new Error("Invalid storage key.");
  try {
    return await readFile(full);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT" || (e as NodeJS.ErrnoException).code === "EISDIR") return null;
    throw e;
  }
}

/** Local filesystem adapter for development and tests. Files live under `<dir>/<bucket>/<key>`. */
export function createLocalStorage(dir: string, assetBaseUrl?: string): ObjectStorage {
  const root = resolve(/*turbopackIgnore: true*/ process.cwd(), dir);
  const pathFor = (bucket: Bucket, key: string) => {
    assertSafeKey(key);
    const base = resolve(root, bucket);
    const full = resolve(base, key);
    if (!full.startsWith(base + sep)) throw new Error("Invalid storage key.");
    return full;
  };
  return {
    async put(bucket, key, body) {
      const file = pathFor(bucket, key);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, body);
    },
    async getSignedUrl(bucket, key) {
      assertSafeKey(key);
      if (bucket === "public" && assetBaseUrl) return `${assetBaseUrl.replace(/\/$/, "")}/${key}`;
      return `local-storage://${bucket}/${key}`;
    },
    async get(bucket, key) {
      return readLocalFile(dir, bucket, key);
    },
    async delete(bucket, key) {
      await rm(pathFor(bucket, key), { force: true });
    },
  };
}
