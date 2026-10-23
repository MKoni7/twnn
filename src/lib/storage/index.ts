import "server-only";
import { serverEnv } from "../env";
import { createLocalStorage, readLocalFile } from "./local";
import { createR2Storage } from "./r2";
import type { ObjectStorage } from "./types";

export type { Bucket, ObjectStorage, PutOptions, SignedUrlOptions } from "./types";
export { assertSafeKey } from "./types";

function r2Configured(env: ReturnType<typeof serverEnv>): boolean {
  return Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_PUBLIC_BUCKET && env.R2_PRIVATE_BUCKET);
}

/**
 * Bytes of a PUBLIC-bucket object from the local filesystem adapter, for GET /api/files/public.
 * Returns undefined when R2 is configured (the CDN serves files then) and null when missing.
 * There is deliberately no equivalent for the private bucket.
 */
export async function readLocalPublicFile(key: string): Promise<Buffer | null | undefined> {
  const env = serverEnv();
  if (r2Configured(env)) return undefined;
  return readLocalFile(env.LOCAL_STORAGE_DIR ?? ".local-storage", "public", key);
}

/** True when files live in R2 (admins are redirected to a presigned URL); false for the local filesystem adapter. */
export function usesRemoteStorage(): boolean {
  return r2Configured(serverEnv());
}

let instance: ObjectStorage | undefined;

/** R2 when all R2_* variables are set, otherwise the local filesystem adapter. */
export function getStorage(): ObjectStorage {
  if (instance) return instance;
  const env = serverEnv();
  const hasR2 =
    env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_PUBLIC_BUCKET && env.R2_PRIVATE_BUCKET;
  instance = hasR2
    ? createR2Storage({
        accountId: env.R2_ACCOUNT_ID!,
        accessKeyId: env.R2_ACCESS_KEY_ID!,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
        buckets: { public: env.R2_PUBLIC_BUCKET!, private: env.R2_PRIVATE_BUCKET! },
        assetBaseUrl: env.NEXT_PUBLIC_ASSET_BASE_URL,
      })
    : createLocalStorage(env.LOCAL_STORAGE_DIR ?? ".local-storage", env.NEXT_PUBLIC_ASSET_BASE_URL);
  return instance;
}
