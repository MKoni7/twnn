"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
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
      {/* The stage has no box: an arch drawn in hairlines over a tinted wash that fades into the page, a keystone,
          and a round plinth with rings spreading over the floor. The piece stands on the plinth. */}
      <div className="hero-stage relative aspect-[4/5.2]">
        <svg aria-hidden viewBox="0 0 100 130" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
          <defs>
            <linearGradient id="arch-wash" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--stage-wash)" stopOpacity="1" />
              <stop offset="0.62" stopColor="var(--stage-wash)" stopOpacity="0.55" />
              <stop offset="0.86" stopColor="var(--stage-wash)" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="arch-fade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff" />
              <stop offset="0.6" stopColor="#fff" />
              <stop offset="0.84" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <mask id="arch-mask" maskContentUnits="userSpaceOnUse">
              <rect x="-20" y="-5" width="140" height="140" fill="url(#arch-fade)" />
            </mask>
            <radialGradient id="plinth-top" cx="0.5" cy="0.35" r="0.65">
              <stop offset="0" stopColor="var(--plinth-hi)" />
              <stop offset="1" stopColor="var(--plinth-top)" />
            </radialGradient>
            <linearGradient id="plinth-side" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="var(--plinth-side-dark)" />
              <stop offset="0.35" stopColor="var(--plinth-side)" />
              <stop offset="1" stopColor="var(--plinth-side-dark)" />
            </linearGradient>
            <radialGradient id="floor-glow" cx="0.5" cy="0.5" r="0.5">
              <stop offset="0" stopColor="var(--stage-wash)" stopOpacity="0.9" />
              <stop offset="1" stopColor="var(--stage-wash)" stopOpacity="0" />
            </radialGradient>
          </defs>
          {/* Wash and hairlines, fading out before the floor. */}
          <path d="M4 125V48a46 46 0 0 1 92 0v77Z" fill="url(#arch-wash)" />
          <g mask="url(#arch-mask)" fill="none" stroke="var(--stage-line)" vectorEffect="non-scaling-stroke">
            <path d="M4 125V48a46 46 0 0 1 92 0v77" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <path d="M8 125V48a42 42 0 0 1 84 0v77" strokeWidth="1" strokeOpacity="0.55" vectorEffect="non-scaling-stroke" />
            <path d="M15 125V50a35 35 0 0 1 70 0v75" strokeWidth="1" strokeOpacity="0.45" strokeDasharray="0.6 1.8" vectorEffect="non-scaling-stroke" />
          </g>
          {/* Keystone. */}
          <path d="M50 0.2l1.6 2.6-1.6 2.6-1.6-2.6Z" fill="var(--brand)" />
          {/* Floor: soft pool of light, rings, plinth with its shadow. */}
          <ellipse cx="50" cy="109" rx="58" ry="13" fill="url(#floor-glow)" />
          <g fill="none" stroke="var(--stage-line)" vectorEffect="non-scaling-stroke">
            <ellipse cx="50" cy="108" rx="40" ry="6.4" strokeOpacity="0.7" vectorEffect="non-scaling-stroke" />
            <ellipse cx="50" cy="109" rx="49" ry="8" strokeOpacity="0.4" vectorEffect="non-scaling-stroke" />
            <ellipse cx="50" cy="110" rx="58" ry="9.8" strokeOpacity="0.2" strokeDasharray="0.8 1.6" vectorEffect="non-scaling-stroke" />
          </g>
          <ellipse cx="50" cy="110.5" rx="33" ry="5" fill="var(--plinth-shadow)" />
          <path d="M18 104v3.6a32 4.8 0 0 0 64 0V104Z" fill="url(#plinth-side)" />
          <ellipse cx="50" cy="104" rx="32" ry="4.8" fill="url(#plinth-top)" />
          <ellipse cx="50" cy="104" rx="32" ry="4.8" fill="none" stroke="var(--plinth-rim)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          <ellipse cx="50" cy="104" rx="20" ry="2.6" fill="var(--plinth-contact)" />
        </svg>
        <div className="hero-arch-fill absolute inset-0">
          <BrandLogo id="arch-logo" title={null} className="absolute top-[13%] left-1/2 w-[46%] -translate-x-1/2" />
        </div>
        <span aria-hidden className="absolute inset-x-[10%] bottom-[1%] flex items-baseline justify-between font-mono text-[0.7rem] tracking-[0.18em] text-muted-foreground uppercase">
          <span>{piece.category} · est. CAD</span>
          <span>No. {pad(index + 1)}</span>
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
