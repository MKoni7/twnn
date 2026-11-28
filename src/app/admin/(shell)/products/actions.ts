"use server";

import { redirect } from "next/navigation";
import { fail, type ActionResult } from "@/contracts/results";
import { runAdminAction } from "@/server/admin-action";
import * as svc from "@/server/services/products";
import { bool, list, nullStr, num, nullNum, optStr, str } from "../../_lib/form";

// Every action: requireAdmin() (inside runAdminAction) -> service (parses with the contract schema,
// runs in a transaction, writes audit_logs) -> revalidate the "catalogue" cache tag.

const TAGS = { tags: ["catalogue"] };
type Prev = ActionResult<unknown> | null;

export async function saveProductAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const id = optStr(fd, "id");
  const result = await runAdminAction(
    (admin) =>
      svc.saveProduct(admin, {
        id,
        name: str(fd, "name"),
        slug: str(fd, "slug"),
        description: optStr(fd, "description"),
        categoryId: str(fd, "categoryId"),
        audience: str(fd, "audience"),
        brand: optStr(fd, "brand"),
        isVerifiedQuality: bool(fd, "isVerifiedQuality"),
        internal: {
          estimatedWeightG: nullNum(fd, "estimatedWeightG"),
          bulkClass: str(fd, "bulkClass"),
          shippingClass: str(fd, "shippingClass") || "standard",
          boxRemoval: bool(fd, "boxRemoval"),
          notes: optStr(fd, "notes"),
        },
      }),
    { ...TAGS, paths: id ? [`/admin/products/${id}`] : ["/admin/products"] },
  );
  if (result.ok && !id) redirect(`/admin/products/${result.data.id}`);
  return result;
}

export async function setStatusAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction((admin) => svc.setProductStatus(admin, { productId, status: str(fd, "status") }), {
    ...TAGS,
    paths: [`/admin/products/${productId}`, "/admin/products"],
  });
}

export async function bulkStatusAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const ids = fd.getAll("productIds").filter((v): v is string => typeof v === "string");
  if (ids.length === 0) return fail("VALIDATION", "Select at least one product.");
  return runAdminAction((admin) => svc.bulkSetStatus(admin, { productIds: ids, status: str(fd, "status") }), {
    ...TAGS,
    paths: ["/admin/products"],
  });
}

export async function attestBrandAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction((admin) => svc.attestBrand(admin, { productId, confirm: bool(fd, "confirm") }), {
    ...TAGS,
    paths: [`/admin/products/${productId}`],
  });
}

export async function generateVariantsAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction((admin) => svc.generateVariants(admin, { productId, sizes: list(fd, "sizes"), colours: list(fd, "colours") }), {
    ...TAGS,
    paths: [`/admin/products/${productId}`],
  });
}

export async function updateVariantAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction(
    (admin) =>
      svc.updateVariant(admin, {
        id: str(fd, "id"),
        availability: str(fd, "availability"),
        weightOverrideG: nullNum(fd, "weightOverrideG"),
        sortOrder: num(fd, "sortOrder") ?? 0,
        active: bool(fd, "active"),
      }),
    { ...TAGS, paths: [`/admin/products/${productId}`] },
  );
}

export async function saveTierAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction(
    (admin) =>
      svc.saveTier(admin, {
        id: optStr(fd, "id"),
        productId,
        code: str(fd, "code"),
        displayName: str(fd, "displayName"),
        description: optStr(fd, "description"),
        isCustomerFacing: bool(fd, "isCustomerFacing"),
        sortOrder: num(fd, "sortOrder") ?? 0,
        active: bool(fd, "active"),
        pricing: {
          valueTier: str(fd, "valueTier"),
          comparableRetail: nullStr(fd, "comparableRetail"),
          manualOverridePrice: nullStr(fd, "manualOverridePrice"),
          overrideReason: optStr(fd, "overrideReason"),
        },
      }),
    { ...TAGS, paths: [`/admin/products/${productId}`] },
  );
}

export async function saveSourceAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction(
    (admin) =>
      svc.saveSource(admin, {
        id: optStr(fd, "id"),
        tierId: str(fd, "tierId"),
        supplierId: str(fd, "supplierId"),
        role: str(fd, "role"),
        sourceUrl: optStr(fd, "sourceUrl"),
        platform: str(fd, "platform"),
        costCny: str(fd, "costCny"),
        estimatedDomesticCny: str(fd, "estimatedDomesticCny") || "0",
        notes: optStr(fd, "notes"),
        active: bool(fd, "active"),
      }),
    { ...TAGS, paths: [`/admin/products/${productId}`] },
  );
}

export async function deactivateSourceAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction((admin) => svc.deactivateSource(admin, { id: str(fd, "id") }), { ...TAGS, paths: [`/admin/products/${productId}`] });
}

export async function attachImageAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction(
    (admin) =>
      svc.attachImage(admin, {
        productId,
        uploadId: str(fd, "uploadId"),
        alt: str(fd, "alt"),
        tierId: nullStr(fd, "tierId"),
        colour: optStr(fd, "colour"),
      }),
    { ...TAGS, paths: [`/admin/products/${productId}`] },
  );
}

export async function updateImageAltAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction((admin) => svc.updateImageAlt(admin, { imageId: str(fd, "imageId"), alt: str(fd, "alt") }), {
    ...TAGS,
    paths: [`/admin/products/${productId}`],
  });
}

/** `direction` is "up" or "down"; the new order is computed server-side from the current order. */
export async function moveImageAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  const imageId = str(fd, "imageId");
  const direction = str(fd, "direction");
  return runAdminAction(
    async (admin) => {
      const detail = await svc.getProductAdmin(productId);
      if (!detail) throw new Error("Product not found.");
      const ids = detail.images.map((i) => i.id);
      const at = ids.indexOf(imageId);
      const to = direction === "up" ? at - 1 : at + 1;
      if (at < 0 || to < 0 || to >= ids.length) return;
      [ids[at], ids[to]] = [ids[to]!, ids[at]!];
      await svc.reorderImages(admin, { productId, orderedImageIds: ids });
    },
    { ...TAGS, paths: [`/admin/products/${productId}`] },
  );
}

export async function deleteImageAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction((admin) => svc.deleteImage(admin, { imageId: str(fd, "imageId") }), { ...TAGS, paths: [`/admin/products/${productId}`] });
}

/** Live engine panel: breakdown for unsaved values (read-only; nothing is persisted). */
export async function previewEngineAction(input: unknown): Promise<ActionResult<svc.EnginePanel>> {
  return runAdminAction((admin) => svc.previewEngine(admin, input));
}

/** Cover picker: called directly from the client with { productId, imageId, scope }. */
export async function setCoverImageAction(input: { productId: string; imageId: string; scope: "product" | "tier" }): Promise<ActionResult<unknown>> {
  return runAdminAction((admin) => svc.setCoverImage(admin, input), { ...TAGS, paths: [`/admin/products/${input.productId}`] });
}

export async function renameTierAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction((admin) => svc.renameTier(admin, { productId, tierId: str(fd, "tierId"), displayName: str(fd, "displayName") }), {
    ...TAGS,
    paths: [`/admin/products/${productId}`],
  });
}

export async function showTierFirstAction(_prev: Prev, fd: FormData): Promise<ActionResult<unknown>> {
  const productId = str(fd, "productId");
  return runAdminAction((admin) => svc.showTierFirst(admin, { productId, tierId: str(fd, "tierId") }), { ...TAGS, paths: [`/admin/products/${productId}`] });
}

/** Trash button on a colour row (bound to the product and tier on the server). */
export async function deleteTierAction(productId: string, tierId: string): Promise<ActionResult<{ deleted: boolean }>> {
  return runAdminAction((admin) => svc.deleteTier(admin, { productId, tierId }), { ...TAGS, paths: [`/admin/products/${productId}`] });
}
