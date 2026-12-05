"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { ARCH_PIECES } from "./arch-pieces";
import type { ArchScene } from "./arch-scene";

const POSTER = "/models/aj1-dior-poster.webp";
const AUTOPLAY_MS = 6000;
const wrap = (i: number) => (i + ARCH_PIECES.length) % ARCH_PIECES.length;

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
 *
 * The niche and the podium are a Blender set: a still render first, then the live 3D set (same camera, so the swap
 * is seamless) with the piece floating over the turning platter. The camera and the set stay still: dragging the piece
 * turns only the piece. Live, [ PREV ] / [ NEXT ] sit either side of the piece and three preview cards (the
 * pieces before, now and after) sit over the podium; swiping the cards changes the piece too.
 */
export function PieceArch({ stageId }: { stageId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<ArchScene | null>(null);
  const [live, setLive] = useState(false);
  const [index, setIndex] = useState(0);
  const [tick, setTick] = useState(0);
  // Autoplay stops for good on the pause button, and for a while under the pointer or keyboard focus (WCAG 2.2.2).
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  // Screen readers hear the counter only when the visitor changes the piece, not on every autoplay step.
  const [announce, setAnnounce] = useState(false);
  // Small renders of each piece for the preview cards, filled in by the scene as the models load.
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const swipeFrom = useRef<number | null>(null);
  const swiped = useRef(false);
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
    const pad = padRef.current;
    const stage = document.getElementById(stageId);
    if (!host || !pad || !stage) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !webglAvailable()) return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const start = () => {
      import("./arch-scene")
        .then(({ mountArchScene }) => (cancelled ? undefined : mountArchScene(host, {
                stage,
                pad,
                onReady: () => setLive(true),
                onThumb: (i, url) => setThumbs((t) => ({ ...t, [i]: url })),
              })))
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

  const onSwipeStart = (e: ReactPointerEvent) => {
    swipeFrom.current = e.clientX;
    swiped.current = false;
  };
  const onSwipeEnd = (e: ReactPointerEvent) => {
    if (swipeFrom.current === null) return;
    const dx = e.clientX - swipeFrom.current;
    swipeFrom.current = null;
    if (Math.abs(dx) > 36) {
      swiped.current = true;
      go(dx < 0 ? 1 : -1);
    }
  };

  return (
    <div
      className="hero-arch relative mx-auto w-full max-w-[22rem] sm:max-w-[28rem] lg:max-w-none"
      onPointerEnter={(e) => e.pointerType === "mouse" && setHeld(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setHeld(false)}
    >
      {/* Studio set, all decorative: the floor running out to both edges of the page and the still of the Blender set
          (niche and podium, their shadows falling on the CSS wall and floor), shown until the live 3D set takes over.
          The live scene moves the floor line with its camera through --floor-y. */}
      <div className="hero-stage group/stage relative aspect-[4/5.2]" data-live={live || undefined}>
        <div aria-hidden className="stage-floor absolute top-(--floor-y,96.9%) -bottom-28 -inset-x-[100vw] z-[-1]" />
        {/* Wider than the stage; the store shell clips what runs past the screen edge. */}
        <div aria-hidden className="stage-render absolute -inset-x-1/4 -top-[2%] -bottom-[12%] transition-opacity duration-700 group-data-live/stage:opacity-0" />
      </div>
      {/* Still render of the sneaker, shown until the live scene takes over. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-[9%] bottom-[29%]">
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
      {/* The live set: the canvas runs well past the stage so the shadows on the wall and floor fade out inside it. It
          sits behind the hero text and takes no pointer events; a drag on the pad above it that starts on the piece turns
          the piece. */}
      <div
        ref={hostRef}
        aria-hidden
        className={`pointer-events-none absolute -top-[3%] -bottom-[20%] -left-[40%] z-[-1] w-[180%] transition-opacity duration-700 [&>canvas]:size-full ${live ? "opacity-100" : "opacity-0"}`}
      />
      <div ref={padRef} aria-hidden className="absolute inset-0 data-[over=true]:cursor-grab data-[dragging=true]:cursor-grabbing" />
      {live ? (
        <>
          <p className="sr-only" aria-live={announce ? "polite" : "off"}>
            Piece {index + 1} of {ARCH_PIECES.length}: {piece.category}
          </p>
          <button type="button" onClick={() => go(-1)} aria-label="Previous piece" className="arch-nav absolute top-[40%] left-0 -translate-x-[8%] sm:-translate-x-1/4">
            <ChevronLeft aria-hidden strokeWidth={1.25} className="size-5" />
            <span className="arch-nav-tag">Prev</span>
          </button>
          <button type="button" onClick={() => go(1)} aria-label="Next piece" className="arch-nav absolute top-[40%] right-0 translate-x-[8%] sm:translate-x-1/4">
            <span className="arch-nav-tag">Next</span>
            <ChevronRight aria-hidden strokeWidth={1.25} className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => setPaused((v) => !v)}
            aria-label={paused ? "Play the pieces" : "Pause the pieces"}
            aria-pressed={paused}
            className="absolute top-0 right-0 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60"
          >
            {paused ? <Play aria-hidden className="size-4" /> : <Pause aria-hidden className="size-4" />}
          </button>
          {/* Preview cards: the piece before, the one showing and the one after. Swipe or tap to change. */}
          <div
            data-no-drag
            className="absolute inset-x-[17%] bottom-[22%] grid touch-pan-y grid-cols-3 gap-[7%] select-none"
            onPointerDown={onSwipeStart}
            onPointerUp={onSwipeEnd}
            onPointerCancel={() => (swipeFrom.current = null)}
          >
            {[-1, 0, 1].map((off) => {
              const i = wrap(index + off);
              const p = ARCH_PIECES[i]!;
              return (
                <button
                  key={`${off}-${p.id}`}
                  type="button"
                  aria-label={off === 0 ? `${p.category}, showing now` : `Show ${p.category}`}
                  aria-current={off === 0 || undefined}
                  onClick={() => {
                    if (swiped.current) {
                      swiped.current = false;
                      return;
                    }
                    if (off !== 0) go(off);
                  }}
                  className="arch-card group relative flex aspect-square items-center justify-center rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
                >
                  {thumbs[i] ? (
                    // eslint-disable-next-line @next/next/no-img-element -- data URL rendered by the scene
                    <img src={thumbs[i]} alt="" draggable={false} className="size-[88%] object-contain" />
                  ) : (
                    <span className="font-mono text-[0.6rem] tracking-[0.14em] text-(--stage-label) uppercase">{p.category}</span>
                  )}
                </button>
              );
            })}
          </div>
          <p aria-hidden className="arch-swipe pointer-events-none absolute inset-x-0 bottom-[16.5%] flex items-center justify-center gap-2 text-[0.8rem]">
            <span>←</span> Swipe to Explore <span>→</span>
          </p>
        </>
      ) : null}
    </div>
  );
}
