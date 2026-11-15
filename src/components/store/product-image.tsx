import { ImageIcon } from "lucide-react";
import type { PublicImage } from "@/contracts/public";
import { publicImageSrcSet, publicImageUrl } from "@/lib/client/images";
import { cn } from "@/lib/utils";

/** Pre-sized 4:5 image from the public bucket (no Vercel optimisation). Empty state when there is no photo. */
export function ProductImage({
  image,
  sizes,
  priority = false,
  className,
}: {
  image: PublicImage | null;
  sizes: string;
  priority?: boolean;
  className?: string;
}) {
  if (!image) {
    return (
      <div
        className={cn(
          "flex aspect-[4/5] w-full flex-col items-center justify-center gap-2 bg-muted text-xs text-muted-foreground",
          className,
        )}
        role="img"
        aria-label="No photo available yet"
      >
        <ImageIcon aria-hidden className="size-6 opacity-60" strokeWidth={1.5} />
        <span>No photo yet</span>
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- pre-generated widths served from the asset host; no Vercel optimisation (D-23)
    <img
      src={publicImageUrl(image.key, 800)}
      srcSet={publicImageSrcSet(image.key)}
      sizes={sizes}
      width={image.width}
      height={image.height}
      alt={image.alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding="async"
      className={cn("aspect-[4/5] w-full bg-muted object-cover", className)}
    />
  );
}
