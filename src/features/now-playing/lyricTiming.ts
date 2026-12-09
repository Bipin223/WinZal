import type { LyricWordTime } from "../../platform/services";

/** Character-weighted word starts, so long words get more of the line. */
export function wordOffsets(words: string[]): number[] {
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
export function wordFractions(words: string[], start: number, end: number, times?: LyricWordTime[] | null) {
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
export function timedSegments(text: string, times?: LyricWordTime[] | null): LyricWordTime[] | null {
  if (!times || times.length < 2) return null;
  const compact = (value: string) => value.replace(/\s+/g, "");
  return compact(times.map((word) => word.text).join("")) === compact(text) ? times : null;
}

/**
 * Option A word sweep, driven only by the smoothed clock (`tSmooth`, seconds)
 * and the exact API `word.at` times. Each word sweeps from its own timestamp
 * over `min(rawSpan, naturalCap)`, so a word with a short slot still finishes
 * before the next one starts and a long pause never hurries the sweep.
 *
 * `wordAt` is the word's API start; `nextAt` the next word's start (or the line
 * end for the last word). `wordLength` shapes the natural cap.
 */
export function wordSweepSpec(
  tSmooth: number,
  wordAt: number,
  nextAt: number,
  wordLength: number,
): { rawP: number; eased: number; sweepDur: number } {
  const rawSpan = Math.max(0.12, nextAt - wordAt);
  const naturalCap = Math.min(0.68, Math.max(0.28, wordLength * 0.095 + 0.14));
  const sweepDur = Math.min(rawSpan, naturalCap);
  const rawP = Math.min(1, Math.max(0, (tSmooth - wordAt) / sweepDur));
  return { rawP, eased: 1 - Math.pow(1 - rawP, 1.55), sweepDur };
}

/** Feathered horizontal mask for Option A (percent keyframes from the spec). */
export function wordSweepMask(eased: number): string {
  if (eased <= 0) return "linear-gradient(90deg, #000 0%, transparent 0%)";
  if (eased >= 1) return "none";
  const pct = eased * 100;
  const solid = Math.max(0, pct - 14).toFixed(1);
  const fade = Math.min(100, pct + 4).toFixed(1);
  return `linear-gradient(90deg, #000 0%, #000 ${solid}%, transparent ${fade}%)`;
}

/** Option B natural pause cap (word length in characters). */
export function continuousWordCap(wordLength: number): number {
  return Math.min(0.75, Math.max(0.26, wordLength * 0.1 + 0.14));
}

/**
 * Option B target position in px for the smoothed clock. Between two API word
 * starts the edge runs from `x0` to `x1`, eased per word, capped by the natural
 * pause cap; past the last word it glides to `totalW + 16` by the line end.
 */
export function continuousTargetPx(
  tSmooth: number,
  starts: { at: number; x: number; length: number }[],
  lineStart: number,
  lineEnd: number,
  totalW: number,
): number {
  if (starts.length === 0) {
    const frac = Math.min(1, Math.max(0, (tSmooth - lineStart) / Math.max(0.01, lineEnd - lineStart)));
    return frac * totalW;
  }
  if (tSmooth <= starts[0].at) return starts[0].x;
  let i = 0;
  for (let k = 0; k < starts.length; k++) if (tSmooth >= starts[k].at) i = k;
  const cur = starts[i];
  const next = starts[i + 1];
  const toAt = next ? next.at : lineEnd;
  const toX = next ? next.x : totalW + 16;
  const cap = continuousWordCap(cur.length);
  const dur = Math.min(Math.max(0.12, toAt - cur.at), cap);
  const frac = Math.min(1, Math.max(0, (tSmooth - cur.at) / dur));
  return cur.x + (toX - cur.x) * (1 - Math.pow(1 - frac, 1.35));
}

/** Option B pixel feather. */
export function continuousMask(px: number, totalW: number): string {
  if (px >= totalW + 14) return "none";
  const solid = Math.max(0, px - 16).toFixed(1);
  const fade = (px + 4).toFixed(1);
  return `linear-gradient(90deg, #000 0px, #000 ${solid}px, transparent ${fade}px)`;
}

/**
 * Compute continuous word progress with a gentle cross-word overlap so the sweep
 * glides across spaces without hitching, plus a right-edge exit overshoot (`> 1`)
 * on the final word so the leading glow exits left-to-right instead of freezing.
 *
 * The lead-in is capped at 16 ms so a word's sweep never starts more than one
 * frame before its API timestamp.
 */
export function wordSweep(
  i: number,
  wordCount: number,
  froms: number[],
  progress: number,
  absolute: number,
  lineEnd: number,
  segments: LyricWordTime[] | null,
  preview: boolean,
  lineDuration = 0,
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
    // Tiny early lead-in on subsequent words eliminates the dead pause at spaces.
    const leadIn = i > 0 ? Math.min(0.016, span * 0.08) : 0;
    raw = (absolute - (from - leadIn)) / (span + leadIn);
  } else {
    const from = froms[i];
    const to = froms[i + 1] ?? 1;
    const span = Math.max(0.0001, to - from);
    // Keep the cross-word overlap at most 16 ms in real time when the caller
    // knows the line duration; otherwise fall back to the old 8% lead-in.
    const leadIn = i > 0 ? Math.min(lineDuration > 0 ? 0.016 / lineDuration : Infinity, span * 0.08) : 0;
    raw = (progress - (from - leadIn)) / (span + leadIn);
  }

  return {
    p: Math.min(1, Math.max(0, raw)),
    raw,
  };
}

/**
 * Continuous line sweep for `continuous-fill`. Word starts are fractions of the
 * rendered line width (measured from the DOM when possible), so proportional
 * fonts do not speed the edge up or slow it down mid-line.
 */
export function continuousLineProgress(
  absolute: number,
  start: number,
  end: number,
  segments: LyricWordTime[] | null,
  wordStarts: number[],
): { lineP: number; overSec: number } {
  const duration = Math.max(0.35, end - start);
  if (segments && segments.length >= 2) {
    const firstAt = segments[0].at;
    const lastEnd = end;
    if (absolute <= firstAt) return { lineP: 0, overSec: 0 };
    if (absolute >= lastEnd) return { lineP: 1, overSec: absolute - lastEnd };
    // Piecewise-linear interpolation across word start timestamps -> continuous X position.
    let segIdx = 0;
    for (let i = 0; i < segments.length; i++) {
      if (absolute >= segments[i].at) segIdx = i;
    }
    const t0 = segments[segIdx].at;
    const t1 = segIdx < segments.length - 1 ? segments[segIdx + 1].at : lastEnd;
    const x0 = wordStarts[segIdx] ?? 0;
    const x1 = segIdx < segments.length - 1 ? (wordStarts[segIdx + 1] ?? 1) : 1;
    const frac = Math.min(1, Math.max(0, (absolute - t0) / Math.max(0.01, t1 - t0)));
    return { lineP: x0 + (x1 - x0) * frac, overSec: 0 };
  }
  const elapsed = absolute - start;
  const lineP = Math.min(1, Math.max(0, elapsed / duration));
  return { lineP, overSec: Math.max(0, elapsed - duration) };
}
