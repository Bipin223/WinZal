import { useEffect, useRef, useState } from "react";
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

/**
 * Compute continuous word progress with a gentle cross-word overlap so the sweep
 * glides across spaces without hitching, plus a right-edge exit overshoot (`> 1`)
 * on the final word so the leading glow exits left-to-right instead of freezing.
 */
function wordSweep(
  i: number,
  wordCount: number,
  froms: number[],
  progress: number,
  absolute: number,
  lineEnd: number,
  segments: LyricWordTime[] | null,
  preview: boolean,
): { p: number; raw: number } {
  const isLast = i === wordCount - 1;
  let raw: number;

  const seg = segments?.[i];
  if (!preview && seg) {
    const from = seg.at;
    const nextAt = segments?.[i + 1]?.at;
    const segEnd = (seg as LyricWordTime & { end?: number }).end;
    // Bridge short inter-word pauses (<= 220 ms) so the sweep flows continuously across spaces.
    const naturalEnd = segEnd && segEnd > from ? segEnd : (nextAt ?? lineEnd);
    const to = !isLast && nextAt && nextAt > naturalEnd && nextAt - naturalEnd <= 0.22 ? nextAt : naturalEnd;
    const span = Math.max(0.08, to - from);
    // Tiny 8% early lead-in on subsequent words eliminates the dead pause at spaces.
    const leadIn = i > 0 ? Math.min(0.045, span * 0.08) : 0;
    raw = (absolute - (from - leadIn)) / (span + leadIn);
  } else {
    const from = froms[i];
    const to = froms[i + 1] ?? 1;
    const span = Math.max(0.0001, to - from);
    const leadIn = i > 0 ? span * 0.08 : 0;
    raw = (progress - (from - leadIn)) / (span + leadIn);
  }

  return {
    p: Math.min(1, Math.max(0, raw)),
    raw,
  };
}

/** Reveal words one by one on the real line clock, not on a fixed stagger. */
function useWordReveal(
  words: string[],
  start: number,
  end: number,
  np: NowPlaying | null,
  preview: boolean,
  wordTimes?: LyricWordTime[] | null,
) {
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
      if (el) el.classList.toggle("in", i <= active);
    });
  });
  return refs;
}

/**
 * The remaining lyric effects. Fill/liquid/spotlight/spark/ambient follow the
 * word that is being sung instead of just playing an entrance, so they stay on
 * the timestamp. Word by Word and Swipe up live in LiveActivity.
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
  fillColor?: LyricFillColor;
}) {
  if (animation === "apple") return <AppleMusicText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} fillColor={fillColor} />;
  if (animation === "glitch") return <GlitchText text={text} />;
  if (animation === "spot") return <SpotlightText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} />;
  if (animation === "continuous-fill") return <ContinuousFillText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} fillColor={fillColor} />;
  if (animation === "spark") return <SparkText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} keepRevealed={keepRevealed} />;
  if (animation === "orbit") return <OrbitText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} />;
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

/**
 * Real Apple Music Sing: soft-feathered liquid sweep + subtle buoyancy lift & bloom per word.
 * Finished/unstarted words cache their quantized state so they never repaint on idle frames,
 * and only the actively sweeping word carries the `.am-hot` drop-shadow filter layer.
 */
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
  const prevP = useRef<number[]>([]);
  const prevHot = useRef<boolean[]>([]);
  const timing = useRef({ start, end });
  timing.current = { start, end };

  useAnimationFrame(() => {
    const duration = preview ? 2.2 : Math.max(0.35, timing.current.end - timing.current.start);
    const elapsed = preview
      ? (performance.now() / 1000) % 2.9
      : np
        ? livePosition(np) - timing.current.start
        : 0;
    const { froms, exact } = wordFractions(words, timing.current.start, timing.current.end, segments ?? wordTimes);
    const sweepDuration = duration * (exact ? 1 : 0.92);
    const progress = Math.max(0, elapsed / sweepDuration);
    const absolute = timing.current.start + elapsed;

    words.forEach((_, i) => {
      const { p } = wordSweep(i, words.length, froms, progress, absolute, timing.current.end, segments, preview);
      const el = refs.current[i];
      if (!el) return;

      // Quantize to 0.002 steps so idle/finished words never trigger style recalc at 144 Hz.
      const q = p <= 0 ? 0 : p >= 1 ? 1 : Math.round(p * 500) / 500;
      const hot = q > 0 && q < 1;
      if (prevP.current[i] === q && prevHot.current[i] === hot) return;
      prevP.current[i] = q;
      if (prevHot.current[i] !== hot) {
        prevHot.current[i] = hot;
        el.classList.toggle("am-hot", hot);
      }

      const bell = hot ? Math.sin(q * Math.PI) : 0;
      el.style.setProperty("--am-p", q.toFixed(3));
      el.style.setProperty("--am-lift", bell.toFixed(3));
      el.style.setProperty("--am-glow", bell.toFixed(3));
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
  const fillRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const prevKey = useRef<string[]>([]);
  const timing = useRef({ start, end });
  timing.current = { start, end };

  useAnimationFrame(() => {
    const duration = preview ? 2.2 : Math.max(0.35, timing.current.end - timing.current.start);
    const elapsed = preview
      ? (performance.now() / 1000) % 2.9
      : np
        ? livePosition(np) - timing.current.start
        : 0;
    const { froms, exact } = wordFractions(words, timing.current.start, timing.current.end, segments ?? wordTimes);
    const sweepDuration = duration * (exact ? 1 : 0.92);
    const progress = Math.max(0, elapsed / sweepDuration);
    const absolute = timing.current.start + elapsed;

    let active = -1;
    froms.forEach((from, i) => {
      if (progress >= from) active = i;
    });
    if (active < 0 && words.length > 0) active = 0;

    words.forEach((_, i) => {
      const isLast = i === words.length - 1;
      const { p: rawP, raw } = wordSweep(i, words.length, froms, progress, absolute, timing.current.end, segments, preview);
      const p = i < active ? 1 : rawP;
      const el = refs.current[i];
      if (!el) return;

      // On the last word, glide the leading glow cleanly off the right edge
      // over a fixed ~0.32 s exit window (independent of word length) instead
      // of freezing on the final character while waiting for the next line.
      let lead = p;
      let hot = p > 0 && p < 1;
      if (i === active && p < 1) {
        lead = Math.max(0.06, p);
        hot = true;
      } else if (isLast && p >= 1) {
        const overSec = Math.max(0, elapsed - sweepDuration);
        const exitFrac = overSec / 0.34;
        if (exitFrac < 1) {
          lead = 1 + exitFrac * 0.38;
          hot = true;
        } else {
          lead = 1.38;
          hot = false;
        }
      } else if (!isLast && p >= 1 && raw < 1.22) {
        // Smoothly hand the glow off across the space into the next word.
        lead = Math.min(1.22, raw);
        hot = true;
      }

      const qP = p <= 0 ? 0 : p >= 1 ? 1 : Math.round(p * 500) / 500;
      const qLead = Math.round(lead * 250) / 250;
      const dim = i !== active && !hot;
      const key = `${qP}|${qLead}|${hot ? 1 : 0}|${dim ? 1 : 0}`;
      if (prevKey.current[i] === key) return;
      prevKey.current[i] = key;

      el.classList.toggle("dim", dim);
      el.classList.toggle("hot", hot);
      el.style.setProperty("--lead", qLead.toFixed(3));

      const fill = fillRefs.current[i];
      if (fill) {
        if (qP <= 0) fill.style.clipPath = animation === "liquid" ? "inset(100% 0 0 0)" : "inset(0 100% 0 0)";
        else if (qP >= 1) fill.style.clipPath = "inset(0 0 0 0)";
        else fill.style.clipPath = animation === "liquid"
          ? `inset(${((1 - qP) * 100).toFixed(2)}% 0 0 0)`
          : `inset(0 ${((1 - qP) * 100).toFixed(2)}% 0 0)`;
      }
    });
  });

  return (
    <span className={`lab-line lab-mode-${animation} lab-fill-color-${fillColor}${np && !np.isPlaying ? " lyr-paused" : ""}`}>
      {words.map((word, i) => (
        <span key={i} ref={(el) => { refs.current[i] = el; }} className="lab-w">
          <span className="lab-base">{word}</span>
          {(animation === "fill" || animation === "liquid") && (
            <span
              ref={(el) => { fillRefs.current[i] = el; }}
              className={`lab-fill ${animation === "fill" ? "lab-fill-right" : "lab-fill-up"}`}
            >
              {word}
            </span>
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

/** Soft light that glides between the centres of the words being sung. */
function SpotlightText({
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
  const segments = timedSegments(text, wordTimes);
  const words = segments ? segments.map((word) => word.text) : text.split(/\s+/).filter(Boolean);
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const spot = useRef<HTMLElement>(null);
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
    let active = -1;
    froms.forEach((from, i) => {
      if (progress >= from) active = i;
    });
    const from = active >= 0 ? froms[active] : 0;
    const to = active >= 0 ? (froms[active + 1] ?? 1) : 1;
    const activeP = active >= 0 ? Math.min(1, Math.max(0, (progress - from) / Math.max(0.0001, to - from))) : 0;
    words.forEach((_, i) => {
      const el = refs.current[i];
      if (!el) return;
      el.classList.toggle("dim", i !== active);
      el.classList.toggle("focus", i === active);
    });
    const el = active >= 0 ? refs.current[active] : null;
    if (!el || !spot.current) return;
    const centre = el.offsetLeft + el.offsetWidth / 2;
    const next = refs.current[active + 1];
    const nextCentre = next ? next.offsetLeft + next.offsetWidth / 2 : centre;
    const eased = activeP * activeP * (3 - 2 * activeP);
    const x = centre + (nextCentre - centre) * eased;
    spot.current.style.transform = `translate3d(${x.toFixed(2)}px, -50%, 0) translate(-50%, 0)`;
  });

  return (
    <span className="lab-line lab-spot-line">
      {words.map((word, i) => (
        <span key={i} ref={(el) => { refs.current[i] = el; }} className="lab-w">
          <span className="lab-base">{word}</span>
          {!segments && i < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
      <i
        ref={spot}
        className="lab-spot"
        style={{ transform: "translate3d(0px, -50%, 0) translate(-50%, 0)" }}
        aria-hidden
      />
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

/** Each word orbits in only when its part of the line is reached. */
function OrbitText({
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
  const refs = useWordReveal(words, start, end, np, preview, wordTimes);
  return (
    <span className={`lab-line lab-orbit-line${np && !np.isPlaying ? " lyr-paused" : ""}`}>
      {words.map((word, i) => (
        <span key={i} ref={(el) => { refs.current[i] = el; }} className="lab-orb">
          {word}
          {i < words.length - 1 ? "\u00A0" : ""}
        </span>
      ))}
    </span>
  );
}

/** Resolves from noise in 420 ms, then stays on the real line. */
function GlitchText({ text }: { text: string }) {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    const glyphs = "!<>-_\\/[]{}=+*^?#01";
    let tick = 0;
    setShown(text);
    const id = window.setInterval(() => {
      tick += 1;
      if (tick >= 11) {
        setShown(text);
        window.clearInterval(id);
        return;
      }
      const resolved = Math.min(1, tick / 11);
      setShown(
        [...text]
          .map((ch, i) => (ch === " " || i / text.length < resolved ? ch : glyphs[Math.floor(Math.random() * glyphs.length)]))
          .join(""),
      );
    }, 38);
    return () => window.clearInterval(id);
  }, [text]);
  return <span className="lab-line lab-glitch tabular-nums">{shown}</span>;
}

function ContinuousFillText({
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
  const lineText = segments ? words.join("") : words.join(" ");
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const prevKey = useRef("");
  const timing = useRef({ start, end });
  timing.current = { start, end };

  // Character-weighted cumulative span of each word along the full line (0..1).
  const totalChars = Math.max(1, lineText.length);
  const charStarts: number[] = [];
  const charEnds: number[] = [];
  let cursor = 0;
  words.forEach((w, idx) => {
    charStarts.push(cursor / totalChars);
    cursor += w.length;
    charEnds.push(cursor / totalChars);
    if (!segments && idx < words.length - 1) cursor += 1; // space
  });

  useAnimationFrame(() => {
    const duration = preview ? 2.2 : Math.max(0.35, timing.current.end - timing.current.start);
    const elapsed = preview
      ? (performance.now() / 1000) % 3.2
      : np
        ? livePosition(np) - timing.current.start
        : 0;
    const sweepDuration = duration * (segments ? 1 : 0.92);
    const absolute = timing.current.start + elapsed;

    let lineP: number;
    let overSec = 0;
    if (!preview && segments && segments.length >= 2) {
      const firstAt = segments[0].at;
      const lastEnd = timing.current.end;
      if (absolute <= firstAt) {
        lineP = 0;
      } else if (absolute >= lastEnd) {
        lineP = 1;
        overSec = absolute - lastEnd;
      } else {
        // Piecewise-linear interpolation across word start timestamps -> continuous X position.
        let segIdx = 0;
        for (let i = 0; i < segments.length; i++) {
          if (absolute >= segments[i].at) segIdx = i;
        }
        const t0 = segments[segIdx].at;
        const t1 = segIdx < segments.length - 1 ? segments[segIdx + 1].at : lastEnd;
        const x0 = charStarts[segIdx];
        const x1 = segIdx < segments.length - 1 ? charStarts[segIdx + 1] : 1;
        const frac = Math.min(1, Math.max(0, (absolute - t0) / Math.max(0.01, t1 - t0)));
        lineP = x0 + (x1 - x0) * frac;
      }
    } else {
      const raw = elapsed / sweepDuration;
      lineP = Math.min(1, Math.max(0, raw));
      overSec = Math.max(0, elapsed - sweepDuration);
    }

    const wrap = wrapRef.current;
    const fill = fillRef.current;
    if (!wrap || !fill) return;

    let lead = lineP;
    let hot = lineP > 0 && lineP < 1;
    if (lineP > 0 && lineP < 1) {
      lead = Math.max(0.015, lineP);
      hot = true;
    } else if (lineP >= 1) {
      const exitFrac = overSec / 0.34;
      if (exitFrac < 1) {
        lead = 1 + exitFrac * 0.24;
        hot = true;
      } else {
        lead = 1.24;
        hot = false;
      }
    }

    const qP = lineP <= 0 ? 0 : lineP >= 1 ? 1 : Math.round(lineP * 1000) / 1000;
    const qLead = Math.round(lead * 500) / 500;
    const key = `${qP}|${qLead}|${hot ? 1 : 0}`;
    if (prevKey.current === key) return;
    prevKey.current = key;

    wrap.classList.toggle("hot", hot);
    wrap.style.setProperty("--lead", qLead.toFixed(4));
    fill.style.clipPath = qP <= 0 ? "inset(0 100% 0 0)" : qP >= 1 ? "inset(0 0 0 0)" : `inset(0 ${((1 - qP) * 100).toFixed(2)}% 0 0)`;
  });

  return (
    <span className={`lab-line lab-mode-fill lab-fill-continuous lab-fill-color-${fillColor}${np && !np.isPlaying ? " lyr-paused" : ""}`}>
      <span ref={wrapRef} className="lab-w">
        <span className="lab-base">{lineText}</span>
        <span ref={fillRef} className="lab-fill lab-fill-right">{lineText}</span>
        <span className="lab-lead" aria-hidden="true">{lineText}</span>
      </span>
    </span>
  );
}

