"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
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
  // Autoplay stops for good on the pause button, and for a while under the pointer or keyboard focus (WCAG 2.2.2).
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  // Screen readers hear the counter only when the visitor changes the piece, not on every autoplay step.
  const [announce, setAnnounce] = useState(false);
  const piece = ARCH_PIECES[index]!;

  const step = useCallback((by: number) => {
    setIndex((i) => (i + by + ARCH_PIECES.length) % ARCH_PIECES.length);
    setTick((t) => t + 1);
  }, []);
  const go = useCallback(
    (by: number) => {
      setAnnounce(true);
      step(by);
    },
    [step],
  );

  useEffect(() => {
    sceneRef.current?.show(index);
  }, [index]);

  // Autoplay while live; an arrow press restarts the wait. A hidden tab waits instead of advancing.
  useEffect(() => {
    if (!live || paused || held) return;
    const id = setTimeout(() => {
      if (!document.hidden) {
        setAnnounce(false);
        step(1);
      } else setTick((t) => t + 1);
    }, AUTOPLAY_MS);
    return () => clearTimeout(id);
  }, [live, paused, held, index, tick, step]);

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
    <div
      className="relative mx-auto w-full max-w-[22rem] sm:max-w-[28rem] lg:max-w-none"
      onPointerEnter={(e) => e.pointerType === "mouse" && setHeld(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setHeld(false)}
    >
      {/* Glass showcase: a frosted arch with a streak of light behind, a glass sphere with an outer ring and a tilted
          orbit, and a dark disc on a metal base. The piece floats inside the sphere. All decorative, drawn in CSS/SVG. */}
      <div className="hero-stage relative aspect-[4/5.2]" data-live={live || undefined}>
        <div className="glass-arch absolute top-[1%] right-[3%] bottom-[16%] left-[30%] rounded-t-full" />
        <div className="glass-orbit absolute top-[6%] left-[-4%] aspect-square w-[108%] rounded-full" />
        <div className="glass-sphere absolute top-[10%] left-[3%] aspect-square w-[94%] rounded-full" />
        <svg aria-hidden viewBox="0 0 100 100" className="absolute top-[10%] left-[3%] aspect-square w-[94%] overflow-visible">
          <g fill="none" stroke="var(--stage-line)" vectorEffect="non-scaling-stroke">
            <ellipse cx="50" cy="50" rx="46" ry="15" transform="rotate(-18 50 50)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <ellipse cx="50" cy="50" rx="38" ry="38" strokeOpacity="0.5" strokeDasharray="0.5 2.5" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          </g>
          <g fill="var(--stage-node)">
            <circle cx="93.7" cy="35.8" r="0.9" />
            <circle cx="6.3" cy="64.2" r="0.9" />
            <circle cx="50" cy="50" r="0.7" />
          </g>
        </svg>
        {/* Equator dots on the outer ring. */}
        <span aria-hidden className="absolute top-[47.6%] left-[-4%] size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-(--stage-node)" />
        <span aria-hidden className="absolute top-[47.6%] right-[-4%] size-2 translate-x-1/2 -translate-y-1/2 rounded-full bg-(--stage-node)" />
        {live ? (
          <span aria-hidden className="absolute inset-x-[-4%] top-[47.6%] flex -translate-y-[calc(100%+0.625rem)] justify-between font-mono text-[0.6875rem] tracking-[0.16em] text-(--stage-label) uppercase">
            <span>3D view</span>
            <span>Drag to turn</span>
          </span>
        ) : null}
        <svg aria-hidden viewBox="0 0 100 130" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <defs>
            <linearGradient id="base-side" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="var(--metal-dark)" />
              <stop offset="0.3" stopColor="var(--metal-hi)" />
              <stop offset="0.55" stopColor="var(--metal)" />
              <stop offset="1" stopColor="var(--metal-dark)" />
            </linearGradient>
            <linearGradient id="disc-side" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="var(--disc-dark)" />
              <stop offset="0.35" stopColor="var(--disc-hi)" />
              <stop offset="1" stopColor="var(--disc-dark)" />
            </linearGradient>
            <radialGradient id="disc-top" cx="0.45" cy="0.3" r="0.7">
              <stop offset="0" stopColor="var(--disc-hi)" />
              <stop offset="1" stopColor="var(--disc)" />
            </radialGradient>
            <radialGradient id="floor-glow" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="var(--stage-wash)" stopOpacity="0.9" />
              <stop offset="1" stopColor="var(--stage-wash)" stopOpacity="0" />
            </radialGradient>
          </defs>
          <ellipse cx="50" cy="121" rx="60" ry="10" fill="url(#floor-glow)" />
          <ellipse cx="50" cy="123" rx="42" ry="5" fill="var(--plinth-shadow)" />
          {/* Metal base. */}
          <path d="M10 108v12a40 5 0 0 0 80 0V108Z" fill="url(#base-side)" />
          <ellipse cx="50" cy="108" rx="40" ry="5" fill="var(--metal-top)" />
          <ellipse cx="50" cy="108" rx="40" ry="5" fill="none" stroke="var(--metal-rim)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          {/* Dark disc the piece stands over. */}
          <path d="M20 103.5v4a30 3.8 0 0 0 60 0v-4Z" fill="url(#disc-side)" />
          <ellipse cx="50" cy="103.5" rx="30" ry="3.8" fill="url(#disc-top)" />
          <ellipse cx="50" cy="103.5" rx="30" ry="3.8" fill="none" stroke="var(--disc-rim)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
        {/* Corner readouts: which piece is showing. */}
        <span aria-hidden className="absolute top-0 left-0 font-mono text-[0.6875rem] leading-4 tracking-[0.16em] text-(--stage-label) uppercase">
          {ARCH_PIECES.map((p, i) => (
            <span key={p.category + i} className={`block ${i === index ? "text-foreground" : ""}`}>
              {pad(i + 1)}
            </span>
          ))}
        </span>
        <span aria-hidden className="absolute top-0 right-0 text-right font-mono text-[0.6875rem] leading-4 tracking-[0.16em] text-(--stage-label) uppercase">
          <span className="block">No. {pad(index + 1)}</span>
          <span className="block">{piece.category}</span>
          <span className="block">Est. CAD</span>
        </span>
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
      {/* Front of the bubble: rim, highlights and reflections over the piece, so it reads as inside the glass. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 aspect-[4/5.2]">
        <div className={`glass-sheen absolute top-[10%] left-[3%] aspect-square w-[94%] rounded-full transition-opacity duration-700 ${live ? "opacity-0" : ""}`} />
      </div>
      {live ? (
        <div className="relative mt-3 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="Previous piece"
            className="inline-flex size-11 items-center justify-center rounded-full border border-border bg-card outline-none hover:border-brand focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            <ChevronLeft aria-hidden className="size-4" />
          </button>
          <p className="min-w-[9.5rem] text-center font-mono text-[0.7rem] tracking-[0.18em] text-muted-foreground uppercase">
            <span aria-live={announce ? "polite" : "off"}>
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
            className="inline-flex size-11 items-center justify-center rounded-full border border-border bg-card outline-none hover:border-brand focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            <ChevronRight aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            aria-label={paused ? "Play the pieces" : "Pause the pieces"}
            aria-pressed={paused}
            className="absolute right-0 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            {paused ? <Play aria-hidden className="size-4" /> : <Pause aria-hidden className="size-4" />}
          </button>
        </div>
      ) : (
        <p aria-hidden className="mt-3 h-11 text-center font-mono text-[0.7rem] tracking-[0.18em] text-muted-foreground uppercase">
          {"\u00a0"}
        </p>
      )}
    </div>
  );
}
