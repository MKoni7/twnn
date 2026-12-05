/**
 * The pieces that take turns in the home arch. Plain data (no three.js) so the arch can render labels and credits on
 * the server; the scene reads the 3D fields. All models are CC BY 4.0 from Sketchfab: the credit line under the arch
 * names the current one, as the licence requires.
 */
export type ArchPiece = {
  id: string;
  /** Short label in the arch, e.g. "Shoes". */
  category: string;
  model: string;
  /** Yaw (radians) at rest; the float and pointer tilt play around it. */
  yaw: number;
  /** Largest side after fitting, in scene units. */
  fit: number;
  /** The sneaker ships as a pair; keep one shoe. */
  keepLeft?: boolean;
  /** The sneaker export carries a full-strength emissive copy of its texture, which flattens the lighting. */
  dropEmissive?: boolean;
  /** Fabric finish in place of the model's own metal/roughness maps; `mono` flattens its colours to dark grey. */
  fabric?: { roughness: number; metalness: number; mono?: boolean };
  /** Room-reflection fill on the piece (default 0.65). Higher on black garments, so seams, zips and the hood's
   * shape read instead of a flat silhouette; it lifts the piece only, never the set. */
  env?: number;
  credit: { title: string; author: string; url: string; changed?: string };
};

export const ARCH_PIECES: readonly ArchPiece[] = [
  {
    id: "sneaker",
    category: "Shoes",
    model: "/models/aj1-dior.glb",
    yaw: Math.PI / 2,
    fit: 3.7,
    keepLeft: true,
    dropEmissive: true,
    credit: {
      title: "AIR JORDAN 1 OG HIGH DIOR",
      author: "SRUSH651",
      url: "https://sketchfab.com/3d-models/air-jordan-1-og-high-dior-73513cef1958404fbab49fc36e7c8905",
      changed: "trimmed to one shoe",
    },
  },
  {
    id: "jacket",
    category: "Jackets",
    model: "/models/goose-parka.glb",
    yaw: 1.05,
    fit: 2.9,
    // Satin-matte quilted nylon, its chest badge dark.
    fabric: { roughness: 0.46, metalness: 0.05, mono: true },
    env: 0.9,
    credit: {
      title: "Canada Goose Winter Jacket",
      author: "maxsbond.work",
      url: "https://sketchfab.com/3d-models/canada-goose-winter-jacket-10bcdbce52954c61bf37846cc1d82ce7",
    },
  },
  {
    id: "fleece",
    category: "Tracksuits",
    model: "/models/tech-fleece.glb",
    yaw: 1.36,
    fit: 2.8,
    env: 1.35,
    credit: {
      title: "Nike Tech Fleece Full Zip Hoodie",
      author: "PROXY",
      url: "https://sketchfab.com/3d-models/nike-tech-fleece-full-zip-hoodie-2c7b8ad3d2274f348efbf0c97978648f",
    },
  },
  {
    id: "duffel",
    category: "Bags",
    model: "/models/lingot-duffel.glb",
    yaw: 1.16,
    fit: 3.4,
    credit: {
      title: "Bag Dinor Lingot 50",
      author: "Roberto Domínguez",
      url: "https://sketchfab.com/3d-models/bag-dinor-lingot-50-bolso-0263ff2ef61b4668a347bd8e8f504aaf",
    },
  },
];
