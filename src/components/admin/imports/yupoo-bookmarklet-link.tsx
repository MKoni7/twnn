"use client";

import { useEffect, useRef } from "react";
import { yupooBookmarkletHref } from "@/lib/yupoo-bookmarklet";

// The draggable "Send to twnn" bookmark (D-D32). React refuses javascript: URLs as props, so the href is set
// on the element directly once mounted, for this site's own origin.

export function YupooBookmarkletLink() {
  const ref = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    ref.current?.setAttribute("href", yupooBookmarkletHref(window.location.origin));
  }, []);
  return (
    <div className="space-y-3">
      <a
        ref={ref}
        onClick={(e) => {
          e.preventDefault();
          alert("Drag this button to your bookmarks bar, then click it while you are on a Yupoo page.");
        }}
        className="inline-flex cursor-grab items-center rounded-md border bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
      >
        Send to twnn
      </a>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Drag the button above to your bookmarks bar (Ctrl+Shift+B shows the bar in Chrome). Made before 18 Nov 2026? Delete the old one and drag it again: the new one copies more photos.</li>
        <li>Stay logged in here, open a Yupoo album, or a category or store page with many albums, and click the bookmark.</li>
        <li>A twnn tab opens and copies each album&apos;s title, ¥ price, link and first 10 photos (up to 50 albums per click), then shows the review screen.</li>
        <li>If nothing opens, allow pop-ups for the Yupoo site and click again.</li>
      </ol>
    </div>
  );
}
