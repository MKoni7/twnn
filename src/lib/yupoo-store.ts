// The Yupoo store behind a supplier link (https://<store>.x.yupoo.com/...). Imports without a supplier use it
// as the supplier name, so every Yupoo row lands on one supplier per store (D-D37). Pure; safe on the client.

const STORE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The store name ("examplestore") from a Yupoo link, or null when the link is not a Yupoo store page. */
export function yupooStoreOf(link: string | null | undefined): string | null {
  if (!link) return null;
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const m = /^([^.]+)\.x\.yupoo\.com$/.exec(url.hostname.toLowerCase());
  return m && STORE.test(m[1]!) ? m[1]! : null;
}
