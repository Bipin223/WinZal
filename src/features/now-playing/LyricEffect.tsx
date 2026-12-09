import { createContext, useContext, useLayoutEffect, useMemo, useRef } from "react";
import { useAnimationFrame } from "motion/react";
import type { LyricAnimation, LyricFillColor } from "../../settings/store";
import { livePosition, type NowPlaying } from "../../platform/media";
import type { LyricWordTime } from "../../platform/services";
import { createLyricClock, tickLyricClock, type LyricClock } from "./lyricClock";
import {
  continuousMask,
  continuousTargetPx,
  timedSegments,
  wordFractions,
  wordSweep,
  wordSweepMask,
  wordSweepSpec,
} from "./lyricTiming";

type LabAnimation = Exclude<LyricAnimation, "word" | "swipe">;

/** Identifies the mounted lyric line, so the clock resets when it changes. */
const LyricLineKey = createContext(0);

/** Option B smoothing per rendered frame (`alpha = 1 - e^-dt/tau`, 60 Hz). */
const LYRIC_SMOOTH_TAU = 0.055 * 60;

/** Soft leading edge (px) so the fill glides across sub-pixels in CPU mode. */
const SWEEP_FEATHER = 1.5;

/**
 * Reveal a fill with a feathered moving edge. Clip-path handles the endpoints
 * (crisp, cheap) and a narrow mask handles the live edge while a word sweeps.
 */
function applySweepClip(fill: HTMLSpanElement, vertical: boolean, p: number) {
  if (p <= 0) {
    // Both axes keep the vertical inset inside the padded box, so the first
    // frame of a Devanagari word cannot show a matra above the em box.
    fill.style.clipPath = vertical ? "inset(100% 0 0 0)" : "inset(-35% 100% -25% 0)";
    fill.style.setProperty("-webkit-mask-image", "none");
    fill.style.setProperty("mask-image", "none");
    return;
  }
  if (p >= 1) {
    // `none`, not `inset(0 0 0 0)`: a finished word must not be clipped by an
    // inset box, or Devanagari matras above/below the em box get cut off.
    fill.style.clipPath = "none";
    fill.style.setProperty("-webkit-mask-image", "none");
    fill.style.setProperty("mask-image", "none");
    return;
  }

  fill.style.clipPath = "none";
  const edge = (vertical ? (1 - p) * 100 : p * 100).toFixed(2);
  const feather = `${SWEEP_FEATHER}px`;
  const mask = vertical
    ? `linear-gradient(180deg, transparent calc(${edge}% - ${feather}), #000 calc(${edge}% + ${feather}))`
    : `linear-gradient(90deg, #000 calc(${edge}% - ${feather}), #000 ${edge}%, transparent calc(${edge}% + ${feather}))`;
  fill.style.setProperty("-webkit-mask-image", mask);
  fill.style.setProperty("mask-image", mask);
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
  lineKey = 0,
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
  /** Identity of the mounted line; a change resets the visual clock. */
  lineKey?: number;
}) {
  if (animation === "apple") return <AppleMusicText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} fillColor={fillColor} />;
  if (animation === "spot") return <SpotlightText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} />;
  if (animation === "continuous-fill") return <ContinuousFillText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} fillColor={fillColor} lineKey={lineKey} />;
  if (animation === "spark") return <SparkText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} keepRevealed={keepRevealed} />;
  if (animation === "orbit") return <OrbitText text={text} start={start} end={end} wordTimes={wordTimes} np={np} preview={preview} />;
  // Only the two word-sweep modes reach WordProgress; anything else is a stale
  // saved value and falls back to the plain word fill.
  return (
    <WordProgress
      animation={animation === "liquid" ? "liquid" : "fill"}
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
      const { p } = wordSweep(i, words.length, froms, progress, absolute, timing.current.end, segments, preview, duration);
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
  const segments = useMemo(() => timedSegments(text, wordTimes), [text, wordTimes]);
  const words = useMemo(
    () => (segments ? segments.map((word) => word.text) : text.split(/\s+/).filter(Boolean)),
    [segments, text],
  );
  const { froms } = useMemo(
    () => wordFractions(words, start, end, segments ?? wordTimes),
    [words, start, end, segments, wordTimes],
  );
  // Word starts in absolute seconds: exact API `word.at` when present, else the
  // character-weighted fallback mapped onto the line.
  const wordStarts = useMemo(() => {
    if (segments && segments.length === words.length) return segments.map((w) => w.at);
    const dur = Math.max(0.35, end - start);
    return froms.map((f) => start + f * dur);
  }, [segments, words.length, froms, start, end]);
  const refs = useRef<(HTMLSpanElement | null)[]>([]);
  const fillRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const prevKey = useRef<string[]>([]);
  const clock = useRef<LyricClock | null>(null);
  const context = useContext(LyricLineKey);
  const timing = useRef({ start, end, text });
  timing.current = { start, end, text };

  useAnimationFrame(() => {
    const now = performance.now();
    const duration = preview ? 2.2 : Math.max(0.35, timing.current.end - timing.current.start);
    let tSmooth: number;
    if (preview) {
      tSmooth = timing.current.start + ((now / 1000) % 2.9);
    } else if (np) {
      clock.current ??= createLyricClock();
      // Reset on a new line: its start seconds or its text.
      const key = `${context}:${timing.current.start}:${timing.current.text}`;
      tSmooth = tickLyricClock(clock.current, livePosition(np, now), np.isPlaying, now, key);
    } else {
      if (clock.current) clock.current.ready = false;
      tSmooth = timing.current.start;
    }
    const isFill = animation === "fill";

    words.forEach((word, i) => {
      const isLast = i === words.length - 1;
      const at = wordStarts[i];
      const nextAt = wordStarts[i + 1] ?? timing.current.end;
      const el = refs.current[i];
      if (!el) return;

      let eased = 0;
      let lead = 0;
      let glow = 0;
      if (isFill) {
        // Option A: exact word.at start, per-word natural cap, eased sweep.
        eased = wordSweepSpec(tSmooth, at, nextAt, word.length).eased;
        lead = Math.max(0, Math.min(1, eased));
        // Glow only while actively sweeping; a finished word stays lit but calm.
        glow = eased > 0 && eased < 1 ? 1 : 0;
      } else {
        // Liquid fill keeps its original timing and look.
        const progress = Math.max(0, (tSmooth - timing.current.start) / duration);
        const { p, raw } = wordSweep(i, words.length, froms, progress, tSmooth, timing.current.end, segments, preview, duration);
        eased = p;
        lead = p;
        if (p > 0 && p < 1) {
          lead = Math.max(0.02, p);
          glow = Math.min(1, raw / 0.05);
        } else if (isLast && p >= 1) {
          const overSec = Math.max(0, tSmooth - timing.current.end);
          const exitFrac = overSec / 0.34;
          lead = exitFrac < 1 ? 1 + exitFrac * 0.38 : 1.38;
          glow = exitFrac < 1 ? 1 - exitFrac : 0;
        } else if (!isLast && p >= 1 && raw < 1.22) {
          lead = Math.min(1.22, raw);
          glow = Math.max(0, 1 - (raw - 1) / 0.22);
        }
      }

      const qP = eased <= 0 ? 0 : eased >= 1 ? 1 : Math.round(eased * 500) / 500;
      const qLead = Math.round(lead * 250) / 250;
      const qGlow = Math.round(glow * 250) / 250;
      const key = `${qP}|${qLead}|${qGlow}`;
      if (prevKey.current[i] === key) return;
      prevKey.current[i] = key;

      el.style.setProperty("--lead", qLead.toFixed(3));
      el.style.setProperty("--glow", qGlow.toFixed(3));

      const fill = fillRefs.current[i];
      if (!fill) return;
      if (isFill) {
        // Option A uses the spec's percent mask, applied to the non-webkit and
        // webkit forms so CPU rendering feathers identically.
        const mask = wordSweepMask(qP);
        fill.style.clipPath = "none";
        fill.style.setProperty("mask-image", mask);
        fill.style.setProperty("-webkit-mask-image", mask);
      } else {
        applySweepClip(fill, true, qP);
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

function ContinuousFillText({
  text,
  start,
  end,
  wordTimes,
  np,
  preview,
  fillColor,
  lineKey = 0,
}: {
  text: string;
  start: number;
  end: number;
  wordTimes?: LyricWordTime[] | null;
  np: NowPlaying | null;
  preview: boolean;
  fillColor: LyricFillColor;
  /** Identity of the mounted line; a change restarts the edge at its x. */
  lineKey?: number;
}) {
  const segments = useMemo(() => timedSegments(text, wordTimes), [text, wordTimes]);
  const words = useMemo(
    () => (segments ? segments.map((word) => word.text) : text.split(/\s+/).filter(Boolean)),
    [segments, text],
  );
  const lineText = useMemo(() => (segments ? words.join("") : words.join(" ")), [segments, words]);
  const { froms } = useMemo(
    () => wordFractions(words, start, end, segments ?? wordTimes),
    [words, start, end, segments, wordTimes],
  );
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const prevKey = useRef("");
  const clock = useRef<LyricClock | null>(null);
  const context = useContext(LyricLineKey);
  const timing = useRef({ start, end, text });
  timing.current = { start, end, text };

  const wordStarts = useRef<{ at: number; x: number; length: number }[]>([]);
  const totalW = useRef(0);
  const smoothPx = useRef(0);
  const prevLineKey = useRef<string | null>(null);

  // Measure real word geometry once per line / resize. Character counts overrun
  // narrow words (`i`, `l`) and underrun wide ones (`W`, `M`), which made the
  // continuous edge speed up and slow down between words.
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    let alive = true;
    const measure = () => {
      if (!alive) return;
      const base = wrap.querySelector(".lab-base");
      const node = base?.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) return;
      const textNode = node as Text;
      if (textNode.data !== lineText) return;
      const box = wrap.getBoundingClientRect();
      if (box.width <= 0) return;
      const range = document.createRange();
      const starts: { at: number; x: number; length: number }[] = [];
      let cursor = 0;
      words.forEach((word, i) => {
        const at = lineText.indexOf(word, cursor);
        if (at < 0) return;
        range.setStart(textNode, at);
        range.setEnd(textNode, at + word.length);
        const rect = range.getBoundingClientRect();
        starts.push({
          // Absolute seconds: exact API word.at, else character-weighted fallback.
          at: segments && segments[i] ? segments[i].at : start + froms[i] * Math.max(0.35, end - start),
          x: Math.max(0, rect.left - box.left),
          length: word.length,
        });
        cursor = at + word.length;
      });
      if (starts.length !== words.length) return;
      starts[0].x = 0;
      for (let i = 1; i < starts.length; i++) starts[i].x = Math.max(starts[i - 1].x, starts[i].x);
      wordStarts.current = starts;
      totalW.current = box.width;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    void document.fonts?.ready.then(measure);
    return () => {
      alive = false;
      observer.disconnect();
    };
  }, [lineText, words, segments, froms, start, end]);

  useAnimationFrame(() => {
    const now = performance.now();
    let tSmooth: number;
    if (preview) {
      tSmooth = timing.current.start + ((now / 1000) % 3.2);
    } else if (np) {
      clock.current ??= createLyricClock();
      tSmooth = tickLyricClock(clock.current, livePosition(np, now), np.isPlaying, now, `${context}:${timing.current.start}:${timing.current.text}`);
    } else {
      if (clock.current) clock.current.ready = false;
      tSmooth = timing.current.start;
    }

    const wrap = wrapRef.current;
    const fill = fillRef.current;
    if (!wrap || !fill) return;

    // A new line (or a fresh mount) starts the edge at the line's own x.
    if (prevLineKey.current !== `${lineKey}:${timing.current.text}`) {
      prevLineKey.current = `${lineKey}:${timing.current.text}`;
      smoothPx.current = wordStarts.current[0]?.x ?? 0;
    }

    const starts = wordStarts.current;
    const width = totalW.current > 0 ? totalW.current : wrap.getBoundingClientRect().width;
    const target = continuousTargetPx(tSmooth, starts, timing.current.start, timing.current.end, width);

    // Light exponential smoothing while playing; snap on pause or a new line.
    if (preview || np?.isPlaying) {
      const alpha = 1 - Math.exp(-LYRIC_SMOOTH_TAU);
      smoothPx.current += (target - smoothPx.current) * alpha;
    } else {
      smoothPx.current = target;
    }
    // Never move backwards: SMTC jitter must not rewind the edge.
    if (smoothPx.current < target - width) smoothPx.current = target;
    const px = Math.max(0, smoothPx.current);
    // The edge only ever advances while playing.
    if (np?.isPlaying) smoothPx.current = Math.max(smoothPx.current, Math.min(px, target + 6));

    const qPx = Math.round(px * 4) / 4;
    const lead = width > 0 ? Math.min(1.24, qPx / width) : 0;
    const qLead = Math.round(lead * 500) / 500;
    const glow = px <= 0 ? 0 : px >= width + 14 ? 0 : 1;
    const key = `${qPx}|${qLead}|${glow}`;
    if (prevKey.current === key) return;
    prevKey.current = key;

    wrap.style.setProperty("--lead", qLead.toFixed(4));
    wrap.style.setProperty("--glow", glow.toFixed(3));
    const mask = continuousMask(qPx, width);
    fill.style.clipPath = "none";
    fill.style.setProperty("mask-image", mask);
    fill.style.setProperty("-webkit-mask-image", mask);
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

