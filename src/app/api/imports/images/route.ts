import { LIMITS } from "@/contracts/inputs";
import { storeImportImage } from "@/server/services/imports";
import { errorResponse, guard, IMPORT_RATE, json } from "../_guard";

// Bulk image upload for an import batch (D-19): one image per request (Vercel's body limit is 4.5 MB),
// magic-byte sniffed and re-encoded to WebP, stored under a generated key; the original file name is kept
// only in import_images so import rows can reference it.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const admin = await guard(request, IMPORT_RATE.image, { checkOrigin: true });
  if (admin instanceof Response) return admin;

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > LIMITS.imageBytesMax + 64 * 1024) return json({ error: "Image must be 4 MB or smaller." }, 413);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "Invalid upload." }, 400);
  }
  const batchId = form.get("batchId");
  const file = form.get("file");
  if (typeof batchId !== "string" || !UUID.test(batchId)) return json({ error: "Missing import." }, 400);
  if (!(file instanceof File)) return json({ error: "Choose an image file." }, 400);
  if (file.size > LIMITS.imageBytesMax) return json({ error: "Image must be 4 MB or smaller." }, 413);

  try {
    const stored = await storeImportImage(admin, { batchId, fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    return json(stored, 201);
  } catch (e) {
    return errorResponse(e, "import image upload");
  }
}
