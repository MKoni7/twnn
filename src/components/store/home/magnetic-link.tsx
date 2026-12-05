"use client";

import Link from "next/link";
import { useEffect, useRef, type ComponentProps } from "react";

/** How far past the button's edge the pull starts, in px. */
const RANGE = 56;
/** Share of the pointer offset the button follows; the label follows a little more, so it seems to float. */
const PULL = 0.32;
const LABEL_PULL = 0.14;

/**
 * A link that leans toward the pointer when it comes near, then springs back when it leaves. Only on devices with a
 * fine pointer that hover, and never with reduced motion; everywhere else it is a plain link.
 */
export function MagneticLink({ children, className, ...props }: ComponentProps<typeof Link>) {
  const ref = useRef<HTMLAnchorElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    const label = labelRef.current;
    if (!el || !label) return;
    const mq = window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)");
    if (!mq.matches) return;

    let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
    const tick = () => {
      x += (tx - x) * 0.18;
      y += (ty - y) * 0.18;
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
      label.style.transform = `translate3d(${((x * LABEL_PULL) / PULL).toFixed(2)}px, ${((y * LABEL_PULL) / PULL).toFixed(2)}px, 0)`;
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.05 ? requestAnimationFrame(tick) : 0;
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };
    const onMove = (e: PointerEvent) => {
      // Measure without the current pull, so the target does not chase itself.
      const r = el.getBoundingClientRect();
      const cx = r.left - x + r.width / 2;
      const cy = r.top - y + r.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const inside = Math.abs(dx) < r.width / 2 + RANGE && Math.abs(dy) < r.height / 2 + RANGE;
      const nx = inside ? dx * PULL : 0;
      const ny = inside ? dy * PULL : 0;
      if (nx !== tx || ny !== ty) {
        tx = nx;
        ty = ny;
        kick();
      }
    };
    const onLeave = () => {
      tx = ty = 0;
      kick();
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      cancelAnimationFrame(raf);
      el.style.transform = "";
      label.style.transform = "";
    };
  }, []);

  return (
    <Link ref={ref} className={className} {...props}>
      <span ref={labelRef} className="inline-flex items-center gap-[inherit]">
        {children}
      </span>
    </Link>
  );
}
