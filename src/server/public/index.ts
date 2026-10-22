import "server-only";
import type { PublicQueries } from "@/contracts/public-queries";
import {
  getProductBySlug,
  getProductCardsByIds,
  getStorefrontSettings,
  listApprovedReviews,
  listCategories,
  listFeaturedProducts,
  listProducts,
  listSizeOptions,
} from "./catalogue";

export {
  getProductBySlug,
  getProductCardsByIds,
  getStorefrontSettings,
  listApprovedReviews,
  listCategories,
  listFeaturedProducts,
  listProducts,
  listSizeOptions,
};

/** All public reads as one object, typed against the frozen contract. */
export const publicQueries: PublicQueries = {
  listCategories,
  listProducts,
  getProductBySlug,
  listFeaturedProducts,
  getProductCardsByIds,
  listSizeOptions,
  listApprovedReviews,
  getStorefrontSettings,
};
