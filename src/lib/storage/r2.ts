import "server-only";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { publicCacheControl } from "./public-path";
import { assertSafeKey, type ObjectStorage } from "./types";

type R2Config = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  buckets: { public: string; private: string };
  assetBaseUrl?: string;
};

/** Cloudflare R2 via the S3 API. */
export function createR2Storage(config: R2Config): ObjectStorage {
  const client = new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  return {
    async put(bucket, key, body, { contentType }) {
      assertSafeKey(key);
      await client.send(
        new PutObjectCommand({ Bucket: config.buckets[bucket], Key: key, Body: body, ContentType: contentType, CacheControl: bucket === "public" ? publicCacheControl(key) : "private, no-store" }),
      );
    },
    async getSignedUrl(bucket, key, options) {
      assertSafeKey(key);
      if (bucket === "public" && config.assetBaseUrl) return `${config.assetBaseUrl.replace(/\/$/, "")}/${key}`;
      return getSignedUrl(client, new GetObjectCommand({ Bucket: config.buckets[bucket], Key: key }), {
        expiresIn: options?.expiresInSeconds ?? 300,
      });
    },
    async get(bucket, key) {
      assertSafeKey(key);
      try {
        const res = await client.send(new GetObjectCommand({ Bucket: config.buckets[bucket], Key: key }));
        return res.Body ? Buffer.from(await res.Body.transformToByteArray()) : null;
      } catch (e) {
        if ((e as { name?: string }).name === "NoSuchKey") return null;
        throw e;
      }
    },
    async delete(bucket, key) {
      assertSafeKey(key);
      await client.send(new DeleteObjectCommand({ Bucket: config.buckets[bucket], Key: key }));
    },
  };
}
