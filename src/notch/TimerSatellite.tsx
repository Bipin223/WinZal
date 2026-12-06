import { useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Timer } from "@phosphor-icons/react";
import { springs } from "../design/motion";
import { formatClock, timer, useRemaining } from "../features/timer/store";

/**
 * A second detached island for a running timer when another activity owns the
 * main pill (gaming, Discord call, music). Clean static timer icon + bold Inter
 * countdown numerals with zero extra visualizer bars or dial animations.
 */
export function TimerSatellite({
  show,
  floating,
  onOpen,
  shift = 0,
  center,
  liquid = false,
}: {
  show: boolean;
  floating: boolean;
  onOpen?: () => void;
  /** Extra px to the right when the activity switch occupies the first slot. */
  shift?: number;
  /** Resting closed-pill centre; keeps the satellite still while the notch springs. */
  center: number;
  liquid?: boolean;
}) {
  const s = timer.use();
  const remaining = useRemaining();
  const move = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const label = s.finished ? "0:00" : remaining >= 3600 ? `${Math.ceil(remaining / 60)}m` : formatClock(remaining);
  const tint = s.finished ? "var(--color-green)" : s.mode === "focus" ? "var(--color-orange)" : "var(--color-green)";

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
          className={`pressable pointer-events-auto relative flex h-8 cursor-pointer items-center gap-1.5 overflow-hidden rounded-full bg-notch px-2.5 ${liquid ? "liquid-surface" : ""}`}
          style={{
            position: "absolute",
            left: "calc(100% + 10px)",
            top: center - 16,
            transformOrigin: "0% 50%",
            color: tint,
            boxShadow: floating ? "0 10px 24px -8px rgb(0 0 0 / 0.65), 0 2px 8px rgb(0 0 0 / 0.3)" : undefined,
          }}
          initial={{ opacity: 0, scale: 0.65, x: shift - 7 }}
          animate={{ opacity: 1, scale: 1, x: shift, transition: springs.snappy }}
          exit={{ opacity: 0, scale: 0.65, x: shift + 5, transition: { duration: 0.14, ease: "easeIn" } }}
        >
          <Timer size={15} weight="bold" className="shrink-0" aria-hidden="true" />
          <span
            className="tabular relative text-[11px] leading-none font-bold tracking-[-0.02em]"
            style={{ fontFamily: '"Inter Variable", Inter, sans-serif' }}
          >
            {label}
          </span>
          {liquid && <span aria-hidden className="liquid-rim absolute inset-0 rounded-full" />}
        </motion.button>
      )}
    </AnimatePresence>
  );
}
