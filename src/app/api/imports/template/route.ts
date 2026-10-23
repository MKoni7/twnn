import { buildCsvTemplate, buildXlsxTemplate } from "@/server/services/imports";
import { errorResponse, guard, IMPORT_RATE, json } from "../_guard";

// Downloadable import template (docs/IMPORTS.md), generated on the fly. Admin only.

export async function GET(request: Request) {
  const admin = await guard(request, IMPORT_RATE.template, { checkOrigin: false });
  if (admin instanceof Response) return admin;
  const format = new URL(request.url).searchParams.get("format");
  try {
    if (format === "xlsx") {
      const body = await buildXlsxTemplate();
      return new Response(new Uint8Array(body), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="catalogue-import-template.xlsx"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    if (format === "csv") {
      return new Response(`﻿${buildCsvTemplate()}\r\n`, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="catalogue-import-template.csv"',
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    return json({ error: "Use ?format=csv or ?format=xlsx." }, 400);
  } catch (e) {
    return errorResponse(e, "import template");
  }
}
