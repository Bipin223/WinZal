import { useRef } from "react";
import { useAnimationFrame } from "motion/react";
import type { LyricAnimation, LyricFillColor } from "../../settings/store";
import { livePosition, type NowPlaying } from "../../platform/media";
import type { LyricWordTime } from "../../platform/services";

type LabAnimation = Exclude<LyricAnimation, "word" | "swipe">;

/** Character-weighted word starts, so long words get more of the line. */
function wordOffsets(words: string[]): number[] {
  const total = words.reduce((n, word) => n + word.length + 1.7, 0) || 1;
  let acc = 0;
  return words.map((word) => {
    const from = acc / total;
    acc += word.length + 1.7;
    return from;
  });
}

/**
 * Exact LRCLIB word starts when the record has them. The old character split
 * stays as the fallback; `exact` also tells effects to use the full line end.
 */
function wordFractions(words: string[], start: number, end: number, times?: LyricWordTime[] | null) {
  if (times && times.length === words.length) {
    const duration = Math.max(0.35, end - start);
    const froms = times.map((word) => Math.min(0.999, Math.max(0, (word.at - start) / duration)));
    for (let i = 1; i < froms.length; i++) froms[i] = Math.max(froms[i - 1], froms[i]);
    return { froms, exact: true };
  }
  return { froms: wordOffsets(words), exact: false };
}

/**
 * Boidu supplies mora/word spans that concatenate back to the line. LRCLIB
 * word timings work too; they simply match the whitespace words. If the
 * timings do not describe this exact text (translation, mismatched edit), keep
 * the old whitespace + character-weight fallback.
 */
function timedSegments(text: string, times?: LyricWordTime[] | null): LyricWordTime[] | null {
  if (!times || times.length < 2) return null;
  const compact = (value: string) => value.replace(/\s+/g, "");
  return compact(times.map((word) => word.text).join("")) === compact(text) ? times : null;
}

/** Reveal words one by one on the real line clock, not on a fixed stagger. */
/**
 * The remaining lyric effects. Fill/liquid/spotlight/spark/ambient follow the
 * word that is being sung instead of just playing an entrance, so they stay on
 * the timestamp. Word by Word and Apple Music live in LiveActivity.
 */
export function LyricEffect({
  animation,
  text,
  start = 0,
  end = 4,
  wordTimes = null,
  np = null,
  preview = false,
  keepRevealed = false,
  fillColor = "white",
}: {
  animation: LabAnimation;
  text: string;
  index: number;
  start?: number;
  end?: number;
  wordTimes?: LyricWordTime[] | null;
  np?: NowPlaying | null;
  preview?: boolean;
  /** Keep the words that have already been sung visible. */
  keepRevealed?: boolean;
  /** Sweep fill color: pure white + white glow or album/visualizer accent + accent glow. */
  fillColor?: LyricFillColor;
}) {
  if (animation === "apple") return <AppleMusicText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} fillColor={fillColor} />;
  if (animation === "spark") return <SparkText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} keepRevealed={keepRevealed} />;
  if (animation === "ambient") return <AmbientText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} />;
  return (
    <WordProgress
      animation={animation}
      text={text}
      start={start}
      end={end}
      wordTimes={wordTimes}
      np={np}
      preview={preview}
      fillColor={fillColor}
    />
  );
}

/** Real Apple Music Sing: soft-feathered liquid sweep + subtle buoyancy lift & bloom per word. */
function AppleMusicText({
  text,
  start,
  end,
  wordTimes,
  np,
  preview,
  fillColor,
}: {
  text: string;
  start: number;
  end: number;
  wordTimes?: LyricWordTime[] | null;
  np: NowPlaying | null;
  preview: boolean;
  fillColor: LyricFillColor;
}) {
  const segments = timedSegments(text, wordTimes);
  const words = segments ? segments.map((word) => word.text) : text.split(/\s+/).filter(Boolean);
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const timing = useRef({ start, end });
  timing.current = { start, end };

  useAnimationFrame(() => {
    const duration = preview ? 2.2 : Math.max(0.35, timing.current.end - timing.current.start);
    const elapsed = preview
      ? (performance.now() / 1000) % 2.6
      : np
        ? livePosition(np) - timing.current.start
        : 0;
    const { froms, exact } = wordFractions(words, timing.current.start, timing.current.end, segments ?? wordTimes);
    const progress = Math.min(1, Math.max(0, elapsed / (duration * (exact ? 1 : 0.92))));
    const absolute = timing.current.start + elapsed;

    words.forEach((_, i) => {
      let p: number;
      const word = segments?.[i];
      if (!preview && word) {
        const from = word.at;
        const to = word.end && word.end > from ? word.end : (segments?.[i + 1]?.at ?? timing.current.end);
        p = Math.min(1, Math.max(0, (absolute - from) / Math.max(0.0001, to - from)));
      } else {
        const from = froms[i];
        const to = froms[i + 1] ?? 1;
        p = Math.min(1, Math.max(0, (progress - from) / Math.max(0.0001, to - from)));
      }
      const el = refs.current[i];
      if (!el) return;
      const bell = Math.sin(p * Math.PI);
      const lift = p > 0 && p < 1 ? bell : 0;
      const glow = p > 0 && p < 1 ? bell : p >= 1 ? 0.16 : 0;
      el.style.setProperty("--am-p", p.toFixed(4));
      el.style.setProperty("--am-lift", lift.toFixed(4));
      el.style.setProperty("--am-glow", glow.toFixed(4));
    });
  });

  return (
    <span className={`lab-line lab-am-line lab-fill-color-${fillColor}${np && !np.isPlaying ? " lyr-paused" : ""}`}>
      {words.map((word, i) => (
        <span key={i} className="inline-flex items-baseline">
          <span ref={(el) => { refs.current[i] = el; }} className="lab-am-word">
            {word}
          </span>
          {!segments && i < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
    </span>
  );
}

/** Shared word-progress clock for fill, liquid, focus and stripe. */
function WordProgress({
  animation,
  text,
  start,
  end,
  wordTimes,
  np,
  preview,
  fillColor,
}: {
  animation: "fill" | "liquid";
  text: string;
  start: number;
  end: number;
  wordTimes?: LyricWordTime[] | null;
  np: NowPlaying | null;
  preview: boolean;
  fillColor: LyricFillColor;
}) {
  const segments = timedSegments(text, wordTimes);
  const words = segments ? segments.map((word) => word.text) : text.split(/\s+/).filter(Boolean);
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const timing = useRef({ start, end });
  timing.current = { start, end };

  useAnimationFrame(() => {
    const duration = preview ? 2.2 : Math.max(0.35, timing.current.end - timing.current.start);
    // (the word clock below uses absolute seconds when real word times exist)
    const elapsed = preview
      ? (performance.now() / 1000) % 2.6
      : np
        ? livePosition(np) - timing.current.start
        : 0;
    const { froms, exact } = wordFractions(words, timing.current.start, timing.current.end, segments ?? wordTimes);
    const progress = Math.min(1, Math.max(0, elapsed / (duration * (exact ? 1 : 0.92))));
    let active = -1;
    froms.forEach((from, i) => {
      if (progress >= from) active = i;
    });
    if (active < 0 && words.length > 0) active = 0;
    // Absolute position on the line clock, so a word can fill over its own
    // start/end instead of stretching until the next word begins.
    const absolute = timing.current.start + elapsed;
    words.forEach((_, i) => {
      let p: number;
      const word = segments?.[i];
      if (!preview && word) {
        const from = word.at;
        const to = word.end && word.end > from ? word.end : (segments?.[i + 1]?.at ?? timing.current.end);
        p = Math.min(1, Math.max(0, (absolute - from) / Math.max(0.0001, to - from)));
      } else {
        const from = froms[i];
        const to = froms[i + 1] ?? 1;
        p = Math.min(1, Math.max(0, (progress - from) / Math.max(0.0001, to - from)));
      }
      // Overlapping word ends must never leave an already-sung word half filled.
      if (i < active) p = 1;
      const el = refs.current[i];
      if (!el) return;
      el.classList.toggle("dim", i !== active);
      el.classList.toggle("hot", i === active);
      // The specular glow band rides the fill's leading edge; keep a small floor
      // on the active word so the very first letter catches the glow right away.
      const lead = i === active ? Math.max(0.06, p) : p;
      el.style.setProperty("--lead", lead.toFixed(4));
      const fill = el.querySelector<HTMLElement>(".lab-fill");
      if (fill) {
        if (p <= 0) fill.style.clipPath = animation === "liquid" ? "inset(100% 0 0 0)" : "inset(0 100% 0 0)";
        else if (p >= 1) fill.style.clipPath = "inset(0 0 0 0)";
        else fill.style.clipPath = animation === "liquid"
          ? `inset(${((1 - p) * 100).toFixed(2)}% 0 0 0)`
          : `inset(0 ${((1 - p) * 100).toFixed(2)}% 0 0)`;
      }
    });
  });

  return (
    <span className={`lab-line lab-mode-${animation} lab-fill-color-${fillColor}${np && !np.isPlaying ? " lyr-paused" : ""}`}>
      {words.map((word, i) => (
        <span key={i} ref={(el) => { refs.current[i] = el; }} className="lab-w">
          <span className="lab-base">{word}</span>
          {(animation === "fill" || animation === "liquid") && (
            <span className={`lab-fill ${animation === "fill" ? "lab-fill-right" : "lab-fill-up"}`}>{word}</span>
          )}
          <span className="lab-lead" aria-hidden="true">
            {word}
          </span>
          {!segments && i < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
    </span>
  );
}

/** Particles burst from each word as it becomes the active one. */
function SparkText({
  text,
  start,
  end,
  wordTimes,
  np,
  preview,
  keepRevealed,
}: {
  text: string;
  start: number;
  end: number;
  wordTimes?: LyricWordTime[] | null;
  np: NowPlaying | null;
  preview: boolean;
  keepRevealed: boolean;
}) {
  const segments = timedSegments(text, wordTimes);
  const words = segments ? segments.map((word) => word.text) : text.split(/\s+/).filter(Boolean);
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const layer = useRef<HTMLSpanElement>(null);
  const lastActive = useRef(-1);
  const timing = useRef({ start, end });
  timing.current = { start, end };

  useAnimationFrame(() => {
    const duration = preview ? 2.2 : Math.max(0.35, timing.current.end - timing.current.start);
    const elapsed = preview
      ? (performance.now() / 1000) % 2.6
      : np
        ? livePosition(np) - timing.current.start
        : 0;
    const { froms, exact } = wordFractions(words, timing.current.start, timing.current.end, wordTimes);
    const progress = Math.min(1, Math.max(0, elapsed / (duration * (exact ? 1 : 0.92))));
    let active = -1;
    froms.forEach((from, i) => {
      if (progress >= from) active = i;
    });
    words.forEach((_, i) => {
      const el = refs.current[i];
      if (!el) return;
      const sung = keepRevealed && i < active;
      el.classList.toggle("dim", keepRevealed ? i > active : i !== active);
      el.classList.toggle("revealed", sung);
      el.classList.toggle("focus", i === active);
    });
    if (np && !np.isPlaying) {
      lastActive.current = -1;
      return;
    }
    if (active < 0 || active === lastActive.current) return;
    lastActive.current = active;
    const el = refs.current[active];
    const host = layer.current;
    if (!el || !host) return;
    const centre = el.offsetLeft + el.offsetWidth / 2;
    for (let i = 0; i < 5; i++) {
      const spark = document.createElement("i");
      const angle = Math.random() * Math.PI * 2;
      const radius = 9 + Math.random() * 15;
      spark.className = "lab-sp";
      spark.style.left = `${centre}px`;
      spark.style.top = "50%";
      spark.style.setProperty("--dx", `${(Math.cos(angle) * radius).toFixed(1)}px`);
      spark.style.setProperty("--dy", `${(Math.sin(angle) * radius - 7).toFixed(1)}px`);
      spark.style.animationDelay = `${(Math.random() * 0.05).toFixed(2)}s`;
      host.appendChild(spark);
      window.setTimeout(() => spark.remove(), 700);
    }
  });

  return (
    <span className="lab-line lab-spark-line">
      {words.map((word, i) => (
        <span key={i} ref={(el) => { refs.current[i] = el; }} className="lab-w">
          <span className="lab-base">{word}</span>
          {!segments && i < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
      <span ref={layer} className="lab-sparks" aria-hidden />
    </span>
  );
}

/** Gentle float/breathe; no per-word blur, and the active word follows the clock. */
function AmbientText({
  text,
  start,
  end,
  wordTimes,
  np,
  preview,
}: {
  text: string;
  start: number;
  end: number;
  wordTimes?: LyricWordTime[] | null;
  np: NowPlaying | null;
  preview: boolean;
}) {
  const words = text.split(/\s+/).filter(Boolean);
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const last = useRef(-1);
  const { froms, exact } = wordFractions(words, start, end, wordTimes);
  useAnimationFrame(() => {
    const duration = preview ? 2.6 : Math.max(0.35, end - start);
    const elapsed = preview
      ? (performance.now() / 1000) % 2.8
      : np
        ? livePosition(np) - start
        : 0;
    const progress = Math.min(1, Math.max(0, elapsed / (duration * (exact ? 1 : 0.92))));
    let active = -1;
    froms.forEach((from, i) => {
      if (progress >= from) active = i;
    });
    if (active === last.current) return;
    last.current = active;
    refs.current.forEach((el, i) => {
      if (el) el.classList.toggle("ambient-active", i === active);
    });
  });
  return (
    <span className={`lab-line lab-ambient-line${np && !np.isPlaying ? " lyr-paused" : ""}`}>
      {words.map((word, i) => (
        <span key={i} ref={(el) => { refs.current[i] = el; }} className="lab-ambient-word">
          {word}
          {i < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
    </span>
  );
}

