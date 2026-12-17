import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import type { PowerMode } from "../../platform/services";
import { Leaf } from "@phosphor-icons/react";
import { BatteryIcon } from "../../ui/glyphs";
import { springs } from "../../design/motion";
import { t } from "../../i18n";

export type PowerOption = {
  mode: PowerMode;
  label: string;
  level: number;
  tone: string;
  color: string;
  dot: string;
};

/**
 * A compact horizontal strip above the Power tile with the four power modes as
 * capsule battery icons. Hold the tile to open, slide onto an icon and release
 * (or click) to apply.
 */
export function PowerMenu({
  options,
  mode,
  busy,
  overridden = false,
  onPick,
  onClose,
}: {
  options: PowerOption[];
  mode: PowerMode;
  busy: boolean;
  overridden?: boolean;
  onPick: (mode: PowerMode) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const picked = useRef(false);
  closeRef.current = onClose;

  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) closeRef.current();
    };
    const id = window.setTimeout(() => window.addEventListener("pointerdown", onDown), 0);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("pointerdown", onDown);
    };
  }, []);

  const choose = (target: PowerMode) => {
    if (picked.current || busy) return;
    picked.current = true;
    onPick(target);
    onClose();
  };

  return (
    <motion.div
      ref={box}
      data-power-menu
      className="absolute right-0 bottom-[calc(100%+8px)] z-50 flex flex-col items-end gap-1.5"
      initial={{ opacity: 0, y: 5, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1, transition: springs.open }}
      exit={{ opacity: 0, y: 4, scale: 0.98, transition: springs.close }}
      style={{ transformOrigin: "100% 100%" }}
    >
      <div className="wz-glass-ctrl relative flex items-center gap-0.5 overflow-hidden rounded-full p-1.5">
        <span aria-hidden className="pointer-events-none absolute inset-x-8 top-0 h-px bg-white/30" />

        {options.map((option) => {
          const active = option.mode === mode;
          return (
            <button
              key={option.mode}
              type="button"
              disabled={busy}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                choose(option.mode);
              }}
              onClick={(event) => {
                event.stopPropagation();
                choose(option.mode);
              }}
              aria-label={option.label}
              className="group relative flex size-8 shrink-0 items-center justify-center rounded-full outline-none transition-opacity duration-150 focus-visible:ring-1 focus-visible:ring-white/25 disabled:opacity-40"
              style={{ color: option.color }}
            >
              <span className="flex transition-transform duration-150 group-hover:scale-110">
                <BatteryIcon variant="capsule" size={24} level={option.level} />
              </span>
              {active && (
                <span
                  aria-hidden
                  className="absolute bottom-0.5 size-1 rounded-full"
                  style={{ backgroundColor: option.color }}
                />
              )}
            </button>
          );
        })}
      </div>
      {overridden && (
        <div className="wz-glass-ctrl flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] leading-none font-medium whitespace-nowrap text-[#ffd60a]">
          <Leaf size={10} weight="fill" aria-hidden />
          <span>{t("Energy Saver is limiting performance")}</span>
        </div>
      )}
    </motion.div>
  );
}
