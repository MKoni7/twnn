import { revalidateTag } from "next/cache";
import { createYupooBatch } from "@/server/services/imports/yupoo";
import { errorResponse, guard, IMPORT_RATE, json } from "../_guard";

// Yupoo album assist (D-D31, D-D32): JSON { albums: [{ url, title?, photos: [ext, ...] }] } -> a new import batch with one
// row per album (title, yuan price and link read from each album's public page). The client then uploads the
// admin's own saved photos to /api/imports/images under the returned file names.

export const maxDuration = 30;

export async function POST(request: Request) {
  const admin = await guard(request, IMPORT_RATE.file, { checkOrigin: true });
  if (admin instanceof Response) return admin;

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > 96 * 1024) return json({ error: "Too much data." }, 413);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid request." }, 400);
  }

  try {
    const result = await createYupooBatch(admin, body);
    revalidateTag("catalogue", { expire: 0 });
    return json(result, 201);
  } catch (e) {
    return errorResponse(e, "yupoo import");
  }
}
