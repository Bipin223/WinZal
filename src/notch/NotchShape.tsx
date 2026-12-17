import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useMotionValue, useTransform, type Transition } from "motion/react";
import type { NotchGeometry } from "./geometry";
import { ShapeHeight, ShapeWidth } from "./liveEdges";

interface Props {
  geometry: NotchGeometry;
  transition: Transition;
  /** Shadow only when the notch "floats" over content (open). */
  elevated: boolean;
  /** Windows island: all corners rounded, accent rim, no top ears. */
  floating?: boolean;
  /** Clear liquid-glass body with a light rim. */
  liquid?: boolean;
  /** Soft content scrim while the glass is very clear (0..1). */
  scrim?: number;
  /** Use a light scrim for dark text on the light theme. */
  scrimLight?: boolean;
  children?: ReactNode;
}

/**
 * The black shape: a body with rounded bottom corners + two concave "ears"
 * at the top that blend the notch into the screen edge.
 *
 * All dimensions are motion values animated directly by springs, no React
 * re-render per frame. Animations are interruptible and keep their velocity
 * (important when hovering in and out quickly).
 */
export function NotchShape({ geometry, transition, elevated, floating = false, liquid = false, scrim = 0, scrimLight = false, children }: Props) {
  const w = useMotionValue(geometry.w);
  const h = useMotionValue(geometry.h);
  const r = useMotionValue(geometry.r);
  const ear = useMotionValue(geometry.ear);
  const shadow = useMotionValue(elevated ? 1 : 0);
  const earOffset = useTransform(ear, (e) => -e + 0.5); // 0.5px overlap against hairlines
  // Whole device pixels, exactly like the L4 notch: the shape is centred, so a
  // fractional size puts its edges (and everything pinned to them) on subpixels
  // that shift every frame. Snapping keeps a spring's tail landing on clean
  // pixels instead of shimmering between them.
  const wPx = useTransform(w, snap);
  const hPx = useTransform(h, snap);

  // True while the size/radius springs are in flight. The liquid backdrop blur
  // is paused during that stretch (see .liquid-surface[data-moving]): re-blurring
  // a growing, clipped layer every frame is the expensive part of opening while
  // a game owns the GPU. The tint, rim and sheen stay unchanged, and the blur is
  // back the moment the shape settles.
  const [moving, setMoving] = useState(false);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      // A clock/stat measurement can land during the initial layout, before this
      // effect flushes. If the geometry already changed, animate to the measured
      // size instead of leaving the initial estimate on screen.
      if (Math.abs(w.get() - geometry.w) < 0.01 && Math.abs(h.get() - geometry.h) < 0.01) return;
    }
    // Settle to within 0.01 px: the live activity follows the width on subpixels, and
    // Motion's default rest threshold ended every spring with a visible ~0.25 px jump.
    const t = { ...transition, restDelta: 0.01, restSpeed: 0.1 };
    const controls = [animate(w, geometry.w, t), animate(h, geometry.h, t), animate(r, geometry.r, t), animate(ear, geometry.ear, t)];
    let alive = true;
    setMoving(true);
    // Restore the blur only after all four springs settle (or are stopped by
    // the next retarget, whose effect keeps `moving` true).
    void Promise.all(controls.map((c) => c.then(() => undefined, () => undefined))).then(() => {
      if (alive) setMoving(false);
    });
    return () => {
      alive = false;
      controls.forEach((c) => c.stop());
    };
  }, [geometry.w, geometry.h, geometry.r, geometry.ear, transition, w, h, r, ear]);

  useEffect(() => {
    const c = animate(shadow, elevated ? 1 : 0, { duration: 0.3, ease: [0.23, 1, 0.32, 1] });
    return () => c.stop();
  }, [elevated, shadow]);

  return (
    <motion.div className="relative" style={{ width: wPx, height: hPx }}>
      {!floating && (
        <>
          <motion.span
            aria-hidden
            className="absolute top-0"
            style={{
              left: earOffset,
              width: ear,
              height: ear,
              background:
                "radial-gradient(circle farthest-side at 0% 100%, transparent calc(100% - 0.75px), var(--color-notch) 100%)",
            }}
          />
          <motion.span
            aria-hidden
            className="absolute top-0"
            style={{
              right: earOffset,
              width: ear,
              height: ear,
              background:
                "radial-gradient(circle farthest-side at 100% 100%, transparent calc(100% - 0.75px), var(--color-notch) 100%)",
            }}
          />
        </>
      )}
      <motion.div
        aria-hidden
        className="absolute inset-0"
        style={{
          opacity: shadow,
          borderTopLeftRadius: floating ? r : 0,
          borderTopRightRadius: floating ? r : 0,
          borderBottomLeftRadius: r,
          borderBottomRightRadius: r,
          boxShadow: "0 18px 40px -10px rgb(0 0 0 / 0.7), 0 4px 12px rgb(0 0 0 / 0.35)",
        }}
      />
      <motion.div
        // clip instead of hidden: no scroll container, so focus/scrollIntoView can't shift the content.
        className={`absolute inset-0 overflow-clip bg-notch ${liquid ? "liquid-surface" : ""}`}
        data-moving={moving ? "true" : undefined}
        style={{
          borderTopLeftRadius: floating ? r : 0,
          borderTopRightRadius: floating ? r : 0,
          borderBottomLeftRadius: r,
          borderBottomRightRadius: r,
          backgroundImage:
            liquid && scrim > 0
              ? `linear-gradient(180deg, rgba(${scrimLight ? "255, 255, 255" : "0, 0, 0"}, ${scrim}), rgba(${scrimLight ? "255, 255, 255" : "0, 0, 0"}, ${scrim * 0.9}))`
              : undefined,
        }}
      >
        {liquid && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-[inherit]"
            style={{
              background:
                "linear-gradient(135deg, rgb(255 255 255 / 0.14), transparent 32%, transparent 70%, rgb(255 255 255 / 0.05))",
              // Attached to the top edge, a light top rim reads as a stray white
              // line. Keep the full rim only on the floating island.
              boxShadow: floating
                ? "inset 0 1px 0 rgb(255 255 255 / 0.28), inset 0 0 0 1px rgb(255 255 255 / 0.07)"
                : "inset 0 -1px 0 rgb(255 255 255 / 0.10), inset 1px 0 0 rgb(255 255 255 / 0.05), inset -1px 0 0 rgb(255 255 255 / 0.05)",
            }}
          />
        )}
        <ShapeWidth.Provider value={w}><ShapeHeight.Provider value={h}>{children}</ShapeHeight.Provider></ShapeWidth.Provider>
      </motion.div>
    </motion.div>
  );
}

/**
 * Whole device pixels (even multiples), exactly like the L4 notch. Rounds a
 * spring's size to the device pixel grid so its tail cannot land between two
 * pixels and shimmer.
 */
function snap(v: number): number {
  const dpr = window.devicePixelRatio || 1;
  return (Math.round((v * dpr) / 2) * 2) / dpr;
}
