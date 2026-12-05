import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useAnimate } from "motion/react";
import { Check, Key, LockSimpleOpen, ShieldCheck } from "@phosphor-icons/react";
import { content, shake, spin, springs } from "../../design/motion";
import { keyboardFocus } from "../../platform/native";
import { t } from "../../i18n";

/**
 * Four-dot PIN entry with smooth spring dots, a soft verifying ring,
 * green unlock pulse, and damped shake on wrong PIN.
 */
export type PinResult = null | string | { lockedFor: number };

export function PinEntry(props: {
  title: string;
  setup?: boolean;
  lockedFor?: number;
  onSubmit: (pin: string) => Promise<PinResult>;
  onCancel?: () => void;
  compact?: boolean;
}) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [wait, setWait] = useState(props.lockedFor ?? 0);
  const input = useRef<HTMLInputElement>(null);
  const [dots, animate] = useAnimate();

  useEffect(() => setWait(props.lockedFor ?? 0), [props.lockedFor]);
  useEffect(() => {
    if (wait <= 0) return;
    const id = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(id);
  }, [wait]);

  useEffect(() => {
    keyboardFocus(true);
    input.current?.focus({ preventScroll: true });
  }, [props.title]);

  const submit = async (value: string) => {
    setBusy(true);
    setError(null);
    const err = await props.onSubmit(value);
    if (err === null) {
      setVerified(true);
      setBusy(false);
      return;
    }
    setBusy(false);
    setPin("");
    if (typeof err === "object") {
      setError(null);
      setWait(err.lockedFor);
    } else {
      setError(err);
    }
    if (dots.current) {
      void animate(dots.current, { transform: shake.keyframes }, shake.transition);
    }
    input.current?.focus({ preventScroll: true });
  };

  const locked = wait > 0;
  const BadgeIcon = verified ? (props.setup ? Check : LockSimpleOpen) : props.setup ? ShieldCheck : Key;

  return (
    <motion.div
      className={`flex h-full flex-col items-center justify-center text-center ${props.compact ? "gap-2 py-3" : "gap-2.5 pb-2"}`}
      initial={{ opacity: 0, filter: "blur(4px)", scale: 0.98 }}
      animate={{ opacity: 1, filter: "blur(0px)", scale: 1, transition: content.enter }}
      exit={{ opacity: 0, filter: "blur(4px)", scale: 0.98, transition: content.exit }}
      onPointerDown={(e) => {
        if (!(e.target instanceof HTMLButtonElement)) {
          e.preventDefault();
          input.current?.focus({ preventScroll: true });
        }
      }}
    >
      {!props.compact && (
        <div className="relative flex size-11 items-center justify-center">
          <AnimatePresence>
            {busy && (
              <motion.svg
                key="ring"
                viewBox="0 0 44 44"
                className="pointer-events-none absolute inset-0 size-11"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1, rotate: 360 }}
                exit={{ opacity: 0, scale: 1.08 }}
                transition={{ rotate: spin, opacity: { duration: 0.16 }, scale: springs.snappy }}
              >
                <circle
                  cx="22"
                  cy="22"
                  r="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeDasharray="38 88"
                  className="text-label/75"
                />
              </motion.svg>
            )}
          </AnimatePresence>
          <motion.div
            animate={{
              scale: verified ? 1.08 : busy ? 0.94 : 1,
            }}
            transition={springs.snappy}
            className={`flex size-10 items-center justify-center rounded-full transition-colors duration-200 ${
              verified
                ? "bg-green/20 text-green"
                : error
                  ? "bg-red/15 text-red"
                  : "bg-fill-2 text-label-2"
            }`}
          >
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={verified ? "ok" : props.setup ? "shield" : "key"}
                initial={{ opacity: 0, scale: 0.6, rotate: -14 }}
                animate={{ opacity: 1, scale: 1, rotate: 0 }}
                exit={{ opacity: 0, scale: 0.6, rotate: 14 }}
                transition={springs.snappy}
              >
                <BadgeIcon size={18} weight="bold" />
              </motion.span>
            </AnimatePresence>
          </motion.div>
        </div>
      )}

      <div>
        <div className="text-body font-medium text-label">{verified ? t("Unlocked") : props.title}</div>
      </div>

      <div ref={dots} className="flex gap-3.5 py-1.5" aria-hidden>
        {[0, 1, 2, 3].map((i) => {
          const filled = i < pin.length;
          return (
            <span key={i} className="relative size-3">
              <span
                className={`absolute inset-0 rounded-full border-[1.5px] transition-colors duration-150 ${
                  verified
                    ? "border-green"
                    : error && !filled
                      ? "border-red/70"
                      : "border-label-3"
                }`}
              />
              <motion.span
                className={`absolute inset-0 rounded-full ${verified ? "bg-green" : "bg-label"}`}
                initial={false}
                animate={{
                  opacity: filled || verified ? 1 : 0,
                  scale: verified ? 1.15 : filled ? 1 : 0.45,
                }}
                transition={springs.peek}
              />
            </span>
          );
        })}
      </div>

      <input
        ref={input}
        value={pin}
        disabled={busy || locked || verified}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        aria-label={props.title}
        maxLength={4}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, "").slice(0, 4);
          setPin(v);
          setError(null);
          if (v.length === 4) void submit(v);
        }}
        onKeyDown={(e) => e.key === "Escape" && props.onCancel && (e.stopPropagation(), props.onCancel())}
        className="pointer-events-none absolute size-px opacity-0"
      />

      <div className="flex h-4 items-center text-caption">
        {locked ? (
          <span className="tabular text-orange">{t("Too many tries · again in {s}", { s: clock(wait) })}</span>
        ) : busy ? (
          <span className="text-label-3">{t("Verifying…")}</span>
        ) : error ? (
          <span className="text-red">{error}</span>
        ) : (
          <span className="text-label-4">{t("Type the digits")}</span>
        )}
      </div>

      {props.onCancel && !verified && (
        <button onClick={props.onCancel} className="pressable text-caption text-label-3 hover:text-label-2">
          {t("Cancel")}
        </button>
      )}
    </motion.div>
  );
}

function clock(secs: number): string {
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

/** Unlock error from Rust → what the PIN entry shows. */
export function unlockResult(code: string): PinResult {
  const [kind, n] = code.split(":");
  if (kind === "wrong") return Number(n) === 1 ? t("Wrong PIN · 1 try left") : t("Wrong PIN · {n} tries left", { n });
  if (kind === "lockout") return { lockedFor: Number(n) };
  return t("Vault can't be read");
}
