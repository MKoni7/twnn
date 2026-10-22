import "server-only";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { assertSafeKey, type Bucket, type ObjectStorage } from "./types";

/** Local filesystem adapter for development and tests. Files live under `<dir>/<bucket>/<key>`. */
export function createLocalStorage(dir: string, assetBaseUrl?: string): ObjectStorage {
  const root = resolve(process.cwd(), dir);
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
    async delete(bucket, key) {
      await rm(pathFor(bucket, key), { force: true });
    },
  };
}
