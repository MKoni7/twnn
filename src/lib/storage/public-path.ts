const SEGMENT = /^[a-z0-9-]{1,64}$/;
const FILE = /^(400|800|1600)\.webp$/;

/**
 * Validates a request path for GET /api/files/public: `{kind}/{uuid}/{width}.webp` (one or two
 * directory segments of [a-z0-9-], then a pre-generated width). Anything else, including
 * `..`, empty or encoded-slash segments, returns null. Returns the storage key otherwise.
 */
export function parsePublicImagePath(path: string[]): string | null {
  if (path.length < 3 || path.length > 4) return null;
  const dirs = path.slice(0, -1);
  const file = path[path.length - 1]!;
  if (!dirs.every((s) => SEGMENT.test(s)) || !FILE.test(file)) return null;
  return [...dirs, file].join("/");
}
