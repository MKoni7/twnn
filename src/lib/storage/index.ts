import "server-only";
import { serverEnv } from "../env";
import { createLocalStorage } from "./local";
import { createR2Storage } from "./r2";
import type { ObjectStorage } from "./types";

export type { Bucket, ObjectStorage, PutOptions, SignedUrlOptions } from "./types";
export { assertSafeKey } from "./types";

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
