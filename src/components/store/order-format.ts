const DATE = new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

/** Server-stable timestamp text (UTC, labelled) so server and client renders agree. */
export function formatUtc(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${DATE.format(d)} UTC`;
}

/** Only https carrier links are rendered as links. */
export function safeCarrierUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
