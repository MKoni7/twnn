import type { Audience, BulkClass, SupplierPlatform, ValueTier } from "../../contracts/enums";

// Synthetic, lawful, UNBRANDED seed catalogue. No real suppliers, URLs or people.
// Costs are CNY fen; tier prices are intentionally NOT seeded (the pricing service prices them via the M2 engine).
// All products are published after pricing except those marked `draft`.
// Per-product weights are synthetic estimates, only where the category has no default weight.

export const CANARY = {
  supplierName: "CANARY_SUPPLIER_7f3a",
  sourceUrl: "https://canary.invalid/7f3a",
  costFen: 777777,
  comparableRetailCents: 888888,
  note: "CANARY_NOTE_7f3a",
} as const;

export type SeedCategory = { slug: string; name: string; parent?: string; weightKey?: string; bulk: BulkClass; sort: number };

/** `weightKey` indexes DEFAULT_SETTINGS.shipping.defaultWeightsG; categories without one need a per-product weight. */
export const SEED_CATEGORIES: SeedCategory[] = [
  { slug: "tops", name: "Tops", bulk: "normal", sort: 1 },
  { slug: "t-shirts", name: "T-shirts", parent: "tops", weightKey: "tshirt", bulk: "compact", sort: 1 },
  { slug: "hoodies", name: "Hoodies", parent: "tops", weightKey: "hoodie", bulk: "normal", sort: 2 },
  { slug: "bottoms", name: "Bottoms", bulk: "normal", sort: 2 },
  { slug: "pants", name: "Pants", parent: "bottoms", bulk: "normal", sort: 1 },
  { slug: "sweatpants", name: "Sweatpants", parent: "bottoms", bulk: "normal", sort: 2 },
  { slug: "shoes", name: "Shoes", bulk: "bulky", sort: 3 },
  { slug: "sneakers", name: "Sneakers", parent: "shoes", weightKey: "shoes_no_box", bulk: "bulky", sort: 1 },
  { slug: "accessories", name: "Accessories", bulk: "compact", sort: 4 },
  { slug: "belts", name: "Belts", parent: "accessories", bulk: "compact", sort: 1 },
  { slug: "hats", name: "Hats", parent: "accessories", bulk: "compact", sort: 2 },
  { slug: "bags", name: "Bags", bulk: "normal", sort: 5 },
  { slug: "backpacks", name: "Backpacks", parent: "bags", bulk: "normal", sort: 1 },
  { slug: "tote-bags", name: "Tote bags", parent: "bags", bulk: "compact", sort: 2 },
];

export type SeedTier = { code: string; name: string; facing: boolean; valueTier: ValueTier; costFen: number; domesticFen: number; comparable?: number };
export type SeedProduct = {
  slug: string;
  name: string;
  description: string;
  category: string;
  audience: Audience;
  verified?: boolean;
  weightG?: number;
  supplier: string;
  platform: SupplierPlatform;
  sizes: string[];
  colours: string[];
  tiers: SeedTier[];
  canary?: boolean;
  /** Stays `draft` after seeding so draft-hiding is testable. */
  draft?: boolean;
};

const single = (valueTier: ValueTier, costFen: number, comparable?: number): SeedTier[] => [
  { code: "default", name: "Standard", facing: false, valueTier, costFen, domesticFen: 600, comparable },
];
const two = (a: [number, number?], b: [number, number?]): SeedTier[] => [
  { code: "standard", name: "Standard", facing: true, valueTier: "standard", costFen: a[0], domesticFen: 600, comparable: a[1] },
  { code: "premium", name: "Premium", facing: true, valueTier: "strong_value", costFen: b[0], domesticFen: 800, comparable: b[1] },
];
const apparel = ["S", "M", "L", "XL"];

export const SEED_SUPPLIERS: { name: string; platform: SupplierPlatform; specialization: string }[] = [
  { name: "Seed Supplier A (synthetic)", platform: "taobao", specialization: "Everyday apparel" },
  { name: "Seed Supplier B (synthetic)", platform: "1688", specialization: "Footwear" },
  { name: "Seed Supplier C (synthetic)", platform: "weidian", specialization: "Bags and accessories" },
  { name: CANARY.supplierName, platform: "direct", specialization: "Leak canary" },
];

export const SEED_PRODUCTS: SeedProduct[] = [
  { slug: "heavyweight-cotton-tee", name: "Heavyweight cotton tee", description: "Boxy 240 gsm cotton t-shirt.", category: "t-shirts", audience: "unisex", supplier: CANARY.supplierName, platform: "direct", sizes: apparel, colours: ["Black", "White"], tiers: [{ code: "standard", name: "Standard", facing: true, valueTier: "standard", costFen: CANARY.costFen, domesticFen: 600, comparable: CANARY.comparableRetailCents }, { code: "premium", name: "Premium", facing: true, valueTier: "strong_value", costFen: 5200, domesticFen: 800, comparable: 4500 }], canary: true },
  { slug: "oversized-plain-tee", name: "Oversized plain tee", description: "Relaxed fit plain t-shirt.", category: "t-shirts", audience: "unisex", supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: apparel, colours: ["Grey", "Navy"], tiers: single("basic", 3200, 2500) },
  { slug: "ribbed-cotton-tank", name: "Ribbed cotton tank", description: "Fitted ribbed tank top.", category: "t-shirts", audience: "women", supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: ["XS", "S", "M", "L"], colours: ["White", "Black"], tiers: single("standard", 2800) },
  { slug: "long-sleeve-pocket-tee", name: "Long sleeve pocket tee", description: "Cotton long sleeve with chest pocket.", category: "t-shirts", audience: "men", supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: apparel, colours: ["Olive", "Sand"], tiers: single("standard", 4100, 3500) },
  { slug: "fleece-pullover-hoodie", name: "Fleece pullover hoodie", description: "Midweight fleece hoodie with kangaroo pocket.", category: "hoodies", audience: "unisex", supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: apparel, colours: ["Black", "Charcoal", "Cream"], tiers: two([9800, 8000], [13800, 11000]) },
  { slug: "zip-up-hoodie", name: "Zip-up hoodie", description: "Full-zip cotton blend hoodie.", category: "hoodies", audience: "men", supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: apparel, colours: ["Black", "Navy"], tiers: single("standard", 10500, 8500) },
  { slug: "cropped-pullover-hoodie", name: "Cropped pullover hoodie", description: "Cropped fit hoodie.", category: "hoodies", audience: "women", draft: true, supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: ["XS", "S", "M", "L"], colours: ["Pink", "Grey"], tiers: single("standard", 9200) },
  { slug: "straight-leg-chino-pants", name: "Straight-leg chino pants", description: "Cotton twill chinos.", category: "pants", audience: "men", weightG: 520, supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: ["30", "32", "34", "36"], colours: ["Khaki", "Black"], tiers: single("standard", 8800, 7000) },
  { slug: "wide-leg-cargo-pants", name: "Wide-leg cargo pants", description: "Relaxed cargo pants with side pockets.", category: "pants", audience: "unisex", weightG: 640, supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: apparel, colours: ["Olive", "Black"], tiers: two([11000, 9000], [15000, 12000]) },
  { slug: "tapered-jogger-sweatpants", name: "Tapered jogger sweatpants", description: "Fleece-lined joggers.", category: "sweatpants", audience: "unisex", weightG: 560, supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: apparel, colours: ["Grey", "Black"], tiers: single("basic", 7600) },
  { slug: "straight-leg-sweatpants", name: "Straight-leg sweatpants", description: "Open-hem heavyweight sweatpants.", category: "sweatpants", audience: "unisex", weightG: 610, supplier: "Seed Supplier A (synthetic)", platform: "taobao", sizes: apparel, colours: ["Heather grey", "Black"], tiers: single("standard", 9400, 7800) },
  { slug: "minimal-leather-sneakers", name: "Minimal leather sneakers", description: "Low-top sneakers in smooth faux leather.", category: "sneakers", audience: "unisex", supplier: "Seed Supplier B (synthetic)", platform: "1688", sizes: ["38", "39", "40", "41", "42", "43", "44"], colours: ["White"], tiers: two([14500, 12000], [21000, 17500]) },
  { slug: "canvas-low-top-sneakers", name: "Canvas low-top sneakers", description: "Vulcanised canvas sneakers.", category: "sneakers", audience: "unisex", supplier: "Seed Supplier B (synthetic)", platform: "1688", sizes: ["36", "37", "38", "39", "40", "41", "42"], colours: ["Black", "White"], tiers: single("basic", 9800) },
  { slug: "running-style-trainers", name: "Running-style trainers", description: "Lightweight mesh trainers.", category: "sneakers", audience: "men", supplier: "Seed Supplier B (synthetic)", platform: "1688", sizes: ["40", "41", "42", "43", "44", "45"], colours: ["Grey", "Black"], tiers: single("strong_value", 17500, 15000) },
  { slug: "reversible-leather-belt", name: "Reversible leather belt", description: "Black/brown reversible belt, plain buckle.", category: "belts", audience: "unisex", weightG: 150, supplier: "Seed Supplier C (synthetic)", platform: "weidian", sizes: ["100 cm", "110 cm", "120 cm"], colours: ["Black/Brown"], tiers: single("basic", 3600) },
  { slug: "canvas-web-belt", name: "Canvas web belt", description: "Adjustable canvas belt.", category: "belts", audience: "unisex", draft: true, weightG: 120, supplier: "Seed Supplier C (synthetic)", platform: "weidian", sizes: ["One size"], colours: ["Olive", "Black"], tiers: single("basic", 2400) },
  { slug: "wool-blend-beanie", name: "Wool-blend beanie", description: "Ribbed knit beanie.", category: "hats", audience: "unisex", weightG: 90, supplier: "Seed Supplier C (synthetic)", platform: "weidian", sizes: ["One size"], colours: ["Black", "Grey", "Camel"], tiers: single("standard", 2200) },
  { slug: "everyday-nylon-backpack", name: "Everyday nylon backpack", description: "Water-resistant 20 L daypack.", category: "backpacks", audience: "unisex", weightG: 620, supplier: "Seed Supplier C (synthetic)", platform: "weidian", sizes: [], colours: ["Black", "Navy"], tiers: two([8800, 7500], [12800, 10500]) },
  { slug: "heavy-canvas-tote", name: "Heavy canvas tote", description: "Natural canvas tote bag with inner pocket.", category: "tote-bags", audience: "unisex", weightG: 380, supplier: "Seed Supplier C (synthetic)", platform: "weidian", sizes: [], colours: ["Natural", "Black"], tiers: single("basic", 3900) },
  { slug: "quilted-crossbody-bag", name: "Quilted crossbody bag", description: "Compact quilted nylon crossbody.", category: "bags", audience: "women", weightG: 340, supplier: "Seed Supplier C (synthetic)", platform: "weidian", sizes: [], colours: ["Black", "Cream"], tiers: single("standard", 7400, 6000) },
];
