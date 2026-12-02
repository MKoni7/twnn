"use client";

import { useEffect, useRef, useState } from "react";
import { BRAND_TEXT } from "@/components/store/content-tokens";
import { cn } from "@/lib/utils";

type Step = { readonly title: string; readonly text: string };

/**
 * The four order steps on an engraved scale (a hairline with fine ticks). A brand dot travels along the scale as the
 * section scrolls through the viewport and each step lights up when the dot reaches it. Horizontal from `lg`, vertical
 * (scale on the left) below. With reduced motion, or before hydration, every step is lit and the dot rests at the end.
 */
export function StepScale({ steps }: { steps: readonly Step[] }) {
  const ref = useRef<HTMLOListElement>(null);
  const [progress, setProgress] = useState(1);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const update = () => {
      frame = 0;
      if (reduce.matches) return setProgress(1);
      const vh = window.innerHeight;
      const top = el.getBoundingClientRect().top;
      setProgress(Math.min(1, Math.max(0, (vh * 0.85 - top) / (vh * 0.6))));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    reduce.addEventListener("change", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      reduce.removeEventListener("change", schedule);
    };
  }, []);

  const pct = `${(progress * 100).toFixed(2)}%`;

  return (
    <ol
      ref={ref}
      style={{ "--p": pct } as React.CSSProperties}
      className={cn(
        "relative mt-8 grid pl-7 lg:grid-cols-4 lg:pt-0 lg:pl-0",
        // engraved scale: 1px rule plus fine ticks (vertical below lg, horizontal from lg)
        "before:absolute before:inset-y-0 before:left-0 before:w-2.5 before:opacity-60 before:content-['']",
        "before:bg-[repeating-linear-gradient(var(--foreground)_0_1px,transparent_1px_12px),linear-gradient(var(--foreground),var(--foreground))]",
        "before:bg-[length:6px_100%,1px_100%] before:bg-no-repeat",
        "lg:before:inset-x-0 lg:before:top-0 lg:before:bottom-auto lg:before:h-2.5 lg:before:w-auto",
        "lg:before:bg-[repeating-linear-gradient(90deg,var(--foreground)_0_1px,transparent_1px_2%),linear-gradient(var(--foreground),var(--foreground))]",
        "lg:before:bg-[length:100%_6px,100%_1px]",
      )}
    >
      {/* filled part of the scale, up to the dot */}
      <span
        aria-hidden
        className="absolute top-0 left-0 h-(--p) w-px bg-brand lg:h-0.5 lg:w-(--p)"
      />
      <span
        aria-hidden
        className="absolute top-(--p) -left-1.5 size-3.5 -translate-y-1/2 rounded-full bg-brand shadow-[0_0_0_4px_var(--background),0_0_0_5px_var(--brand)] lg:top-0 lg:left-(--p) lg:-translate-x-1/2"
      />
      {steps.map((s, i) => {
        const lit = progress >= i / steps.length - 0.001;
        return (
          <li
            key={s.title}
            className={cn(
              "pb-8 transition-opacity duration-500 motion-reduce:transition-none lg:pt-8 lg:pr-6 lg:pb-0",
              lit ? "opacity-100" : "opacity-45",
            )}
          >
            <p className={cn("font-mono text-xs font-semibold tracking-[0.14em]", BRAND_TEXT)}>
              STEP {i + 1}
            </p>
            <h3 className="mt-1.5 text-xl font-light tracking-tight lg:text-2xl">{s.title}</h3>
            <p className="mt-2 max-w-[28ch] text-sm text-pretty text-muted-foreground">{s.text}</p>
          </li>
        );
      })}
    </ol>
  );
}
