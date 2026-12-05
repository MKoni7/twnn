import { cn } from "@/lib/utils";
import { LOGO_PATH, LOGO_VIEWBOX } from "./brand-logo-path";

/**
 * The embossed "twnn" script mark: one traced path drawn three times (soft shade up-left, light rim down-right, face).
 * Colours come from CSS variables so each surface can tune the emboss: --logo-face, --logo-rim, --logo-shade.
 * `id` must be unique on the page (it names the shared path and the blur filter).
 */
export function BrandLogo({ id, className, title = "twnn" }: { id: string; className?: string; title?: string | null }) {
  const pathId = `${id}-p`;
  const blurId = `${id}-b`;
  return (
    <svg
      viewBox={LOGO_VIEWBOX}
      className={cn("brand-logo block h-auto overflow-visible", className)}
      role={title ? "img" : undefined}
      aria-label={title ?? undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <defs>
        <path id={pathId} d={LOGO_PATH} />
        <filter id={blurId} x="-5%" y="-10%" width="110%" height="120%">
          <feGaussianBlur stdDeviation="1.2" />
        </filter>
      </defs>
      <use href={`#${pathId}`} className="fill-(--logo-shade)" transform="translate(-2.6 -2.4)" filter={`url(#${blurId})`} />
      <use href={`#${pathId}`} className="fill-(--logo-rim)" transform="translate(2 2)" />
      <use href={`#${pathId}`} className="fill-(--logo-face)" />
    </svg>
  );
}
