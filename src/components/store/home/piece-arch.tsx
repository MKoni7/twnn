"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { BrandLogo } from "@/components/store/brand-logo";
import { ARCH_PIECES } from "./arch-pieces";
import type { ArchScene } from "./arch-scene";

const POSTER = "/models/aj1-dior-poster.webp";
const AUTOPLAY_MS = 6000;
const pad = (n: number) => String(n).padStart(2, "0");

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
 * idle, and only with WebGL and without a reduced-motion preference, three.js and the models are fetched and the live
 * scene fades in over the still. Live, the pieces take turns (every few seconds, or with the arrows). A failed load
 * just leaves the still in place.
 */
export function PieceArch({ stageId }: { stageId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ArchScene | null>(null);
  const [live, setLive] = useState(false);
  const [index, setIndex] = useState(0);
  const [tick, setTick] = useState(0);
  const piece = ARCH_PIECES[index]!;

  const go = useCallback((step: number) => {
    setIndex((i) => (i + step + ARCH_PIECES.length) % ARCH_PIECES.length);
    setTick((t) => t + 1);
  }, []);

  useEffect(() => {
    sceneRef.current?.show(index);
  }, [index]);

  // Autoplay while live; an arrow press restarts the wait. A hidden tab waits instead of advancing.
  useEffect(() => {
    if (!live) return;
    const id = setTimeout(() => {
      if (!document.hidden) go(1);
      else setTick((t) => t + 1);
    }, AUTOPLAY_MS);
    return () => clearTimeout(id);
  }, [live, index, tick, go]);

  useEffect(() => {
    const host = hostRef.current;
    const stage = document.getElementById(stageId);
    if (!host || !stage) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !webglAvailable()) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const start = () => {
      import("./arch-scene")
        .then(({ mountArchScene }) => (cancelled ? undefined : mountArchScene(host, { stage, onReady: () => setLive(true) })))
        .then((scene) => {
          if (!scene) return;
          if (cancelled) scene.dispose();
          else {
            sceneRef.current = scene;
            dispose = scene.dispose;
          }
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
      sceneRef.current = null;
      dispose?.();
    };
  }, [stageId]);

  return (
    <div className="relative mx-auto w-full max-w-[18rem] sm:max-w-[22rem] lg:max-w-none">
      <div className="hero-arch relative aspect-[4/5.2] rounded-t-full rounded-b-3xl p-[3px]">
        <div className="relative size-full overflow-hidden rounded-t-full rounded-b-[calc(1.5rem-3px)] hero-arch-fill">
          {/* Niche details: two inner arch lines, the floor's contact shadow. */}
          <svg aria-hidden viewBox="0 0 100 130" preserveAspectRatio="none" className="absolute inset-0 size-full">
            <path d="M7 130V57a43 43 0 0 1 86 0v73" fill="none" stroke="var(--niche-line)" strokeWidth="0.35" vectorEffect="non-scaling-stroke" />
            <path d="M13 130V57a37 37 0 0 1 74 0v73" fill="none" stroke="var(--niche-line)" strokeWidth="0.35" strokeDasharray="1 2.2" vectorEffect="non-scaling-stroke" />
          </svg>
          <div aria-hidden className="hero-arch-floor absolute top-[76.5%] left-1/2 h-[9%] w-[70%] -translate-x-1/2" />
          <BrandLogo id="arch-logo" title={null} className="absolute top-[14%] left-1/2 w-[46%] -translate-x-1/2" />
          <span aria-hidden className="absolute inset-x-6 bottom-6 flex items-baseline justify-between font-mono text-[0.65rem] tracking-[0.18em] text-[oklch(0.4_0.03_55)] uppercase">
            <span>{piece.category} · est. CAD</span>
            <span>No. {pad(index + 1)}</span>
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
      {live ? (
        <div className="mt-3 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous piece"
            className="inline-flex size-9 items-center justify-center rounded-full border border-border bg-card outline-none hover:border-brand focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            <ChevronLeft aria-hidden className="size-4" />
          </button>
          <p className="min-w-[9.5rem] text-center font-mono text-[0.65rem] tracking-[0.18em] text-muted-foreground uppercase">
            <span aria-live="polite">
              {pad(index + 1)} / {pad(ARCH_PIECES.length)}
              <span className="sr-only">: {piece.category}</span>
            </span>
            <span aria-hidden className="block">
              Drag to turn
            </span>
          </p>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="Next piece"
            className="inline-flex size-9 items-center justify-center rounded-full border border-border bg-card outline-none hover:border-brand focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            <ChevronRight aria-hidden className="size-4" />
          </button>
        </div>
      ) : (
        <p aria-hidden className="mt-3 h-9 text-center font-mono text-[0.65rem] tracking-[0.18em] text-muted-foreground uppercase">
          {"\u00a0"}
        </p>
      )}
    </div>
  );
}
