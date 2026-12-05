import { cn } from "@/lib/utils";
import { LOGO_PATH, LOGO_VIEWBOX } from "./brand-logo-path";

/**
 * The embossed "twnn" script mark: one traced path drawn three times (soft shade up-left, light rim down-right, face).
 * Colours come from CSS variables so each surface can tune the emboss: --logo-face, --logo-rim, --logo-shade.
 * `id` must be unique on the page (it names the shared path and the blur filter).
 * `relief` draws it instead as a thick, rounded relief raised out of the plaster wall (see ReliefLogo).
 */
export function BrandLogo({
  id,
  className,
  title = "twnn",
  relief = false,
}: {
  id: string;
  className?: string;
  title?: string | null;
  relief?: boolean;
}) {
  const pathId = `${id}-p`;
  const blurId = `${id}-b`;
  if (relief) return <ReliefLogo id={id} className={className} title={title} />;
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

/**
 * The mark as a puffy plaster relief: the strokes thickened with a round stroke in the wall colour, then one filter
 * rounds them off with soft inner light from the upper left, soft inner shade to the lower right and a soft drop
 * shadow down-right on the wall. Colours: --relief-face, --relief-hi, --relief-lo, --relief-drop.
 */
function ReliefLogo({ id, className, title }: { id: string; className?: string; title: string | null }) {
  const pathId = `${id}-p`;
  const fx = `${id}-r`;
  const flood = (v: string) => ({ floodColor: `var(${v})` });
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
        <filter id={fx} x="-8%" y="-12%" width="120%" height="130%" colorInterpolationFilters="sRGB">
          {/* Drop shadow down-right: a wide soft one and a tighter contact one. */}
          <feGaussianBlur in="SourceAlpha" stdDeviation="4" result="wide" />
          <feOffset in="wide" dx="4.5" dy="5" result="wideOff" />
          <feFlood style={flood("--relief-drop")} />
          <feComposite in2="wideOff" operator="in" result="drop" />
          <feGaussianBlur in="SourceAlpha" stdDeviation="1.4" result="near" />
          <feOffset in="near" dx="1.6" dy="1.8" result="nearOff" />
          <feFlood style={flood("--relief-drop")} />
          <feComposite in2="nearOff" operator="in" result="contact" />
          {/* Rounded body: the edges facing up-left catch light, those facing down-right fall into shade. */}
          <feOffset in="SourceAlpha" dx="3" dy="3" result="downRight" />
          <feComposite in="SourceAlpha" in2="downRight" operator="out" result="hiEdge" />
          <feGaussianBlur in="hiEdge" stdDeviation="1.8" result="hiSoft" />
          <feComposite in="hiSoft" in2="SourceAlpha" operator="in" result="hiMask" />
          <feFlood style={flood("--relief-hi")} />
          <feComposite in2="hiMask" operator="in" result="hi" />
          <feOffset in="SourceAlpha" dx="-3" dy="-3" result="upLeft" />
          <feComposite in="SourceAlpha" in2="upLeft" operator="out" result="loEdge" />
          <feGaussianBlur in="loEdge" stdDeviation="2" result="loSoft" />
          <feComposite in="loSoft" in2="SourceAlpha" operator="in" result="loMask" />
          <feFlood style={flood("--relief-lo")} />
          <feComposite in2="loMask" operator="in" result="lo" />
          <feMerge>
            <feMergeNode in="drop" />
            <feMergeNode in="contact" />
            <feMergeNode in="SourceGraphic" />
            <feMergeNode in="lo" />
            <feMergeNode in="hi" />
          </feMerge>
        </filter>
      </defs>
      <use
        href={`#${pathId}`}
        className="fill-(--relief-face) stroke-(--relief-face)"
        strokeWidth={5}
        strokeLinejoin="round"
        strokeLinecap="round"
        filter={`url(#${fx})`}
      />
    </svg>
  );
}
