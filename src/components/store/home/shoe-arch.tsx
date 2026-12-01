"use client";

import { useEffect, useRef, useState } from "react";
import { BrandLogo } from "@/components/store/brand-logo";

const POSTER = "/models/aj1-dior-poster.webp";

function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

/**
 * Hero arch: a still render of the sneaker is the server-rendered content (and the LCP-safe fallback). Once the page is
 * idle, and only with WebGL and without a reduced-motion preference, three.js and the model are fetched and the live
 * scene fades in over the still. A failed load just leaves the still in place.
 */
export function ShoeArch({ stageId }: { stageId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    const stage = document.getElementById(stageId);
    if (!host || !stage) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !webglAvailable()) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const start = () => {
      import("./shoe-scene")
        .then(({ mountShoeScene }) => (cancelled ? undefined : mountShoeScene(host, { stage, onReady: () => setLive(true) })))
        .then((scene) => {
          if (!scene) return;
          if (cancelled) scene.dispose();
          else dispose = scene.dispose;
        })
        .catch(() => {
          /* The still render stays. */
        });
    };
    // Safari has no requestIdleCallback: a short timeout after hydration does the same job there.
    const hasIdle = typeof window.requestIdleCallback === "function";
    const idle = hasIdle ? window.requestIdleCallback(start, { timeout: 2500 }) : 0;
    const timer = hasIdle ? undefined : setTimeout(start, 1200);
    return () => {
      cancelled = true;
      if (hasIdle) window.cancelIdleCallback(idle);
      clearTimeout(timer);
      dispose?.();
    };
  }, [stageId]);

  return (
    <div className="relative mx-auto w-full max-w-[18rem] sm:max-w-[22rem] lg:max-w-none">
      <div className="hero-arch relative aspect-[4/5.2] rounded-t-full rounded-b-3xl p-[3px]">
        <div className="relative size-full overflow-hidden rounded-t-full rounded-b-[calc(1.5rem-3px)] hero-arch-fill">
          <BrandLogo id="arch-logo" title={null} className="absolute top-[14%] left-1/2 w-[46%] -translate-x-1/2" />
          <span aria-hidden className="absolute inset-x-6 bottom-6 font-mono text-[0.65rem] tracking-[0.18em] text-muted-foreground uppercase">
            Shoes · est. CAD
          </span>
        </div>
      </div>
      {/* The piece overflows the arch sideways, as in the design. */}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 -left-[5%] w-[110%] sm:-left-[15%] sm:w-[130%]">
        {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size decorative still; next/image adds nothing here */}
        <img
          src={POSTER}
          alt=""
          width={720}
          height={762}
          fetchPriority="low"
          decoding="async"
          className={`absolute inset-0 size-full object-contain transition-opacity duration-700 ${live ? "opacity-0" : "opacity-100"}`}
        />
      </div>
      <div
        ref={hostRef}
        aria-hidden
        className={`absolute inset-y-0 -left-[5%] w-[110%] sm:-left-[15%] sm:w-[130%] cursor-grab touch-pan-y transition-opacity duration-700 data-[dragging=true]:cursor-grabbing [&>canvas]:size-full ${live ? "opacity-100" : "opacity-0"}`}
      />
      <p aria-hidden className="mt-3 text-center font-mono text-[0.65rem] tracking-[0.18em] text-muted-foreground uppercase">
        {live ? "Drag to turn" : " "}
      </p>
    </div>
  );
}
