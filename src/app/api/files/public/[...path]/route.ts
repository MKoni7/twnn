import { NextResponse } from "next/server";
import { readLocalPublicFile } from "@/lib/storage";
import { parsePublicImagePath, publicCacheControl } from "@/lib/storage/public-path";

// Dev/test file serving for the LOCAL storage adapter's public bucket (ARCHITECTURE §7).
// With R2 configured the CDN serves images and this route answers 404. The private bucket is
// never reachable here: the reader is hard-wired to "public".

const notFound = () => new NextResponse("Not found", { status: 404, headers: { "X-Content-Type-Options": "nosniff" } });

export async function GET(_request: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const key = parsePublicImagePath(path);
  if (!key) return notFound();
  let body: Buffer | null | undefined;
  try {
    body = await readLocalPublicFile(key);
  } catch {
    return notFound();
  }
  if (!body) return notFound();
  return new NextResponse(new Uint8Array(body), {
    status: 200,
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(body.length),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": publicCacheControl(key),
    },
  });
}
