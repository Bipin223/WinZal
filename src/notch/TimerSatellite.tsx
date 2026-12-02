import { useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import { springs } from "../design/motion";
import { formatClock, timer, useRemaining } from "../features/timer/store";

/** Describe a clockwise SVG pie wedge starting from 12 o'clock (0..1). */
function piePath(cx: number, cy: number, r: number, fraction: number): string {
  const f = Math.min(0.9999, Math.max(0.0001, fraction));
  const angle = f * Math.PI * 2 - Math.PI / 2;
  const x = cx + r * Math.cos(angle);
  const y = cy + r * Math.sin(angle);
  const large = f > 0.5 ? 1 : 0;
  return `M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${large} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z`;
}

/**
 * A second detached island for a running timer when another activity owns the
 * main pill (gaming, Discord call, music). Combines an animated pie-sweep
 * stopwatch, 11 px bold Inter numerals, and a sleek bottom progress bar.
 */
export function TimerSatellite({
  show,
  floating,
  onOpen,
  shift = 0,
  liquid = false,
}: {
  show: boolean;
  floating: boolean;
  onOpen?: () => void;
  /** Extra px to the right when the activity switch occupies the first slot. */
  shift?: number;
  liquid?: boolean;
}) {
  const s = timer.use();
  const remaining = useRemaining();
  const move = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const elapsed = s.duration > 0 ? Math.min(1, Math.max(0, 1 - remaining / s.duration)) : 1;
  const label = s.finished ? "0:00" : remaining >= 3600 ? `${Math.ceil(remaining / 60)}m` : formatClock(remaining);
  const tint = s.finished ? "var(--color-green)" : s.mode === "focus" ? "var(--color-orange)" : "var(--color-green)";
  const sweep = s.finished ? 1 : elapsed;

  return (
    <AnimatePresence>
      {show && (
        <motion.button
          key="timer-satellite"
          type="button"
          data-flyout-hit
          aria-label="Open timer"
          onClick={(event) => {
            event.stopPropagation();
            if (dragged.current) {
              dragged.current = false;
              return;
            }
            onOpen?.();
          }}
          onPointerDown={(event) => {
            move.current = { x: event.screenX, y: event.screenY };
            dragged.current = false;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!move.current) return;
            if (Math.hypot(event.screenX - move.current.x, event.screenY - move.current.y) > 8) dragged.current = true;
          }}
          onPointerUp={(event) => {
            event.stopPropagation();
            if (dragged.current) {
              onOpen?.();
              window.setTimeout(() => {
                dragged.current = false;
              }, 350);
            }
            move.current = null;
          }}
          whileTap={{ scale: 0.94 }}
          className={`pressable pointer-events-auto relative flex h-8 cursor-pointer items-center gap-1.5 overflow-hidden rounded-full bg-notch px-2.5 pb-[2px] ${liquid ? "liquid-surface" : ""}`}
          style={{
            position: "absolute",
            left: "calc(100% + 10px)",
            top: 0,
            bottom: 0,
            marginTop: "auto",
            marginBottom: "auto",
            transformOrigin: "0% 50%",
            color: tint,
            boxShadow: floating ? "0 10px 24px -8px rgb(0 0 0 / 0.65), 0 2px 8px rgb(0 0 0 / 0.3)" : undefined,
          }}
          initial={{ opacity: 0, scale: 0.65, x: shift - 7 }}
          animate={{ opacity: 1, scale: 1, x: shift, transition: springs.snappy }}
          exit={{ opacity: 0, scale: 0.65, x: shift + 5, transition: { duration: 0.14, ease: "easeIn" } }}
        >
          {/* Animated bold stopwatch matching the pie-sweep dial */}
          <svg viewBox="0 0 24 24" className="size-[16px] shrink-0" aria-hidden="true">
            <rect x="10.8" y="1.6" width="2.4" height="2.4" fill="currentColor" />
            <rect x="8.8" y="1" width="6.4" height="2" rx="1" fill="currentColor" />
            <path d="M18.4 5.2l1.8 1.8" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" />
            <path d="M17.3 6.3l1.1-1.1" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
            <circle cx="12" cy="13.4" r="8.2" fill="none" stroke="currentColor" strokeWidth="2.3" />
            {sweep >= 0.999 ? (
              <circle cx="12" cy="13.4" r="6.2" fill="currentColor" opacity="0.45" />
            ) : sweep > 0.002 ? (
              <path d={piePath(12, 13.4, 6.2, sweep)} fill="currentColor" opacity="0.45" />
            ) : null}
            <circle cx="12" cy="13.4" r="1.5" fill="currentColor" />
          </svg>
          <span
            className="tabular relative text-[11px] leading-none font-bold tracking-[-0.02em]"
            style={{ fontFamily: '"Inter Variable", Inter, sans-serif' }}
          >
            {label}
          </span>
          {/* Option D bottom progress bar */}
          <span className="pointer-events-none absolute right-2.5 bottom-[3px] left-2.5 h-[2px] overflow-hidden rounded-full bg-white/15">
            <span
              className="block h-full rounded-full transition-[width] duration-150"
              style={{ width: `${Math.round(sweep * 100)}%`, backgroundColor: "currentColor" }}
            />
          </span>
          {liquid && <span aria-hidden className="liquid-rim absolute inset-0 rounded-full" />}
        </motion.button>
      )}
    </AnimatePresence>
  );
}
