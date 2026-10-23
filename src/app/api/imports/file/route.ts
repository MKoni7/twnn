import { revalidateTag } from "next/cache";
import { LIMITS } from "@/contracts/inputs";
import { createImportBatch } from "@/server/services/imports";
import { errorResponse, guard, IMPORT_RATE, json } from "../_guard";

// Admin catalogue import upload (docs/IMPORTS.md step 1-2, SECURITY §6): multipart .csv/.xlsx, <= 10 MB,
// <= 5,000 rows. The raw file is kept in the PRIVATE bucket; rows are parsed (no formula evaluation),
// normalized, validated and stored for review.

export async function POST(request: Request) {
  const admin = await guard(request, IMPORT_RATE.file, { checkOrigin: true });
  if (admin instanceof Response) return admin;

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > LIMITS.importBytesMax + 64 * 1024) return json({ error: "The file must be 10 MB or smaller." }, 413);

  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return json({ error: "Invalid upload." }, 400);
  }
  if (!(file instanceof File)) return json({ error: "Choose a .csv or .xlsx file." }, 400);
  if (file.size > LIMITS.importBytesMax) return json({ error: "The file must be 10 MB or smaller." }, 413);

  try {
    const result = await createImportBatch(admin, { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    revalidateTag("catalogue", { expire: 0 });
    return json(result, 201);
  } catch (e) {
    return errorResponse(e, "import upload");
  }
}
