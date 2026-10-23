import "server-only";

export type Bucket = "public" | "private";

export type PutOptions = { contentType: string };
export type SignedUrlOptions = { expiresInSeconds?: number };

export interface ObjectStorage {
  put(bucket: Bucket, key: string, body: Uint8Array, options: PutOptions): Promise<void>;
  /**
   * Time-limited read URL. For the public bucket with a configured asset base URL this is the
   * plain public URL. The local adapter returns a `local-storage://` URL (no HTTP route in M1).
   */
  getSignedUrl(bucket: Bucket, key: string, options?: SignedUrlOptions): Promise<string>;
  /** Object bytes, or null when the key does not exist. Used for private -> public copies on review approval. */
  get(bucket: Bucket, key: string): Promise<Buffer | null>;
  delete(bucket: Bucket, key: string): Promise<void>;
}

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9/_.-]{0,254}$/;

/** Keys are generated server-side (docs/SECURITY.md §6); reject anything path-like or odd. */
export function assertSafeKey(key: string): void {
  if (!SAFE_KEY.test(key) || key.includes("..") || key.includes("//") || key.endsWith("/")) {
    throw new Error("Invalid storage key.");
  }
}
