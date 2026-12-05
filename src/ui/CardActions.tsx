import type { ReactNode } from "react";
import type { Icon, IconWeight } from "@phosphor-icons/react";
import { ArrowsOutSimple, Check } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { springs } from "../design/motion";
import { t } from "../i18n";
import { ChatBubbleIcon } from "./ChatBubbleIcon";

/** Compact, shrink-wrapped Liquid Glass top action capsule (`w-fit`, zero dead space). */
export function CardActionCapsule({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`wz-glass-ctrl inline-flex h-6 w-fit items-center gap-[1px] rounded-full p-[2px] transition-[opacity,transform] duration-150 ease-out ${className}`}
    >
      {children}
    </div>
  );
}

/** 20 px icon button inside a `CardActionCapsule`. */
export function CardCapsuleButton({
  label,
  icon: I,
  copied = false,
  active = false,
  danger = false,
  weight = "bold",
  className = "",
  onClick,
}: {
  label: string;
  icon: Icon;
  copied?: boolean;
  active?: boolean;
  danger?: boolean;
  weight?: IconWeight;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`pressable relative flex size-5 items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 ease-out active:scale-90 ${
        active
          ? "bg-[#ffd60a]/20 text-[#ffd60a] hover:bg-[#ffd60a]/30"
          : danger
            ? "text-white/90 hover:bg-[#ff453a]/35 hover:text-[#ff8a80]"
            : "text-white/90 hover:bg-white/20 hover:text-white"
      } ${className}`}
    >
      <span className="relative flex size-full items-center justify-center rounded-full">
        {copied && (
          <motion.span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full border border-white/70"
            initial={{ opacity: 0.7, scale: 0.55 }}
            animate={{ opacity: 0, scale: 1.55 }}
            transition={{ duration: 0.5, ease: "easeOut" }}
          />
        )}
        <AnimatePresence initial={false}>
          {copied ? (
            <motion.span
              key="check"
              className="absolute inset-0 flex items-center justify-center"
              initial={{ opacity: 0, scale: 0.3, rotate: -25 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={springs.snappy}
            >
              <Check size={11} weight="bold" />
            </motion.span>
          ) : (
            <motion.span
              key="icon"
              className="absolute inset-0 flex items-center justify-center"
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.7 }}
              transition={springs.snappy}
            >
              <I size={11} weight={weight} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </button>
  );
}

/** Centered 26 px frosted Liquid Glass circle for expanding image cards. */
export function CardExpandButton({
  label = t("Preview"),
  className = "",
  onClick,
}: {
  label?: string;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`wz-glass-ctrl pressable flex size-[26px] items-center justify-center rounded-full text-white/95 transition-[opacity,transform,filter] duration-150 ease-out hover:scale-105 hover:brightness-110 active:scale-95 ${className}`}
    >
      <ArrowsOutSimple size={12} weight="bold" />
    </button>
  );
}

/** A checkmark that pops in when something was copied. */
export function CopyCheck({ size = 14, className = "" }: { size?: number; className?: string }) {
  return (
    <motion.span
      aria-hidden
      className={`inline-flex ${className}`}
      initial={{ opacity: 0, scale: 0.3, rotate: -25 }}
      animate={{ opacity: 1, scale: 1, rotate: 0 }}
      transition={springs.snappy}
    >
      <Check size={size} weight="bold" />
    </motion.span>
  );
}

/** Compact 22 px Liquid Glass Ask AI pill with the solid iPhone iMessage icon. */
export function AskAIPill({ onClick, className = "" }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label={t("Ask AI")}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`wz-glass-ctrl pressable inline-flex h-[22px] w-fit items-center justify-center gap-[5px] rounded-full pr-[9px] pl-[7px] text-[10.5px] font-semibold tracking-[-0.01em] whitespace-nowrap text-white transition-[opacity,transform,filter] duration-150 ease-out hover:brightness-110 active:scale-95 ${className}`}
    >
      <ChatBubbleIcon size={11} weight="fill" />
      {t("Ask AI")}
    </button>
  );
}

export function CardButton({
  label,
  icon: I,
  copied = false,
  active = false,
  weight = "bold",
  className = "",
  onClick,
}: {
  label: string;
  icon: Icon;
  copied?: boolean;
  active?: boolean;
  weight?: IconWeight;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`pressable flex size-7 items-center justify-center rounded-full border border-white/10 backdrop-blur-md transition-[background-color,color,opacity,transform,border-color] duration-200 ease-out hover:scale-105 hover:border-white/25 ${
        active ? "bg-white text-black" : "bg-black/35 text-white hover:bg-black/55"
      } ${className}`}
    >
      <span className="relative flex size-full items-center justify-center rounded-full">
        {copied && (
          <motion.span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-full border border-white/70"
            initial={{ opacity: 0.7, scale: 0.55 }}
            animate={{ opacity: 0, scale: 1.55 }}
            transition={{ duration: 0.55, ease: "easeOut" }}
          />
        )}
        <AnimatePresence initial={false}>
          {copied ? (
            <motion.span
              key="check"
              className="absolute inset-0 flex items-center justify-center"
              initial={{ opacity: 0, scale: 0.3, rotate: -25 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, scale: 0.6 }}
              transition={springs.snappy}
            >
              <Check size={14} weight="bold" />
            </motion.span>
          ) : (
            <motion.span
              key="icon"
              className="absolute inset-0 flex items-center justify-center"
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.7 }}
              transition={springs.snappy}
            >
              <I size={14} weight={weight} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </button>
  );
}

/** A checkmark that pops in when something was copied. */
