import { test } from "node:test";
import assert from "node:assert/strict";
import { createLyricClock, tickLyricClock } from "../src/features/now-playing/lyricClock.ts";
import {
  continuousLineProgress,
  timedSegments,
  wordFractions,
  wordSweep,
} from "../src/features/now-playing/lyricTiming.ts";
import type { LyricWordTime } from "../src/platform/services.ts";

const START = 100;
const END = 106;
const WORDS = ["Hold", "the", "line", "through", "every", "jitter"];
const SEGMENTS: LyricWordTime[] = [
  { text: "Hold", at: 100.0, end: 100.6 },
  { text: "the", at: 100.7, end: 101.6 },
  { text: "line", at: 101.8, end: 102.7 },
  { text: "through", at: 102.9, end: 104.0 },
  { text: "every", at: 104.2, end: 105.2 },
  { text: "jitter", at: 105.4, end: 106.0 },
];
const TEXT = WORDS.join(" ");

function pAt(
  i: number,
  absolute: number,
  start = START,
  end = END,
  segments: LyricWordTime[] | null = SEGMENTS,
  preview = false,
) {
  const words = segments ? segments.map((word) => word.text) : WORDS;
  const { froms } = wordFractions(words, start, end, segments);
  const duration = Math.max(0.35, end - start);
  const progress = Math.max(0, (absolute - start) / duration);
  return wordSweep(i, words.length, froms, progress, absolute, end, segments, preview, duration).p;
}

test("sweep progress stays monotonic under ±40ms SMTC jitter", () => {
  const clock = createLyricClock();
  const { froms } = wordFractions(WORDS, START, END, SEGMENTS);
  const duration = END - START;
  const previous = WORDS.map(() => -Infinity);
  let lastPosition = -Infinity;
  let lastP = WORDS.map(() => 0);

  let seed = 0x1a2b3c4d;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  let reportAt = 0;
  let reported = START + (random() * 2 - 1) * 0.04;

  for (let frame = 0; frame < 60 * 8; frame++) {
    const now = (frame * 1000) / 60;
    if (now >= reportAt + 1000) {
      reportAt = now;
      reported = START + now / 1000 + (random() * 2 - 1) * 0.04;
    }
    const raw = reported + (now - reportAt) / 1000;
    const position = tickLyricClock(clock, raw, true, now, String(START));

    assert.ok(position >= lastPosition, `clock rewound at frame ${frame}`);
    const progress = Math.max(0, (position - START) / duration);
    WORDS.forEach((_, i) => {
      const { p } = wordSweep(i, WORDS.length, froms, progress, position, END, SEGMENTS, false);
      assert.ok(p >= previous[i] - 1e-12, `word ${i} progress rewound at frame ${frame}`);
      assert.ok(p - lastP[i] < 0.05, `word ${i} jumped ${(p - lastP[i]).toFixed(3)} in one frame`);
      previous[i] = p;
      lastP[i] = p;
    });
    lastPosition = position;
  }

  assert.ok(Math.abs(lastPosition - (START + 8)) < 0.05, `clock drifted ${lastPosition - (START + 8)}s`);
});

test("large seeks snap, small corrections blend, pause freezes (new clock contract)", () => {
  const clock = createLyricClock();
  assert.equal(tickLyricClock(clock, 30, true, 0, "a"), 30);
  assert.equal(tickLyricClock(clock, 32, true, 16, "a"), 32, "forward seek must snap");
  assert.equal(tickLyricClock(clock, 29, true, 32, "a"), 29, "backward seek must snap");

  const smooth = createLyricClock();
  assert.equal(tickLyricClock(smooth, 10, true, 0, "a"), 10);
  const first = tickLyricClock(smooth, 10.04, true, 16, "a");
  assert.ok(first > 10, "clock must advance");
  assert.ok(first < 10.04, "40 ms correction must not land in one frame");
  let now = 16;
  let raw = 10.04;
  let position = first;
  for (let i = 0; i < 12; i++) {
    now += 16;
    raw += 0.016;
    position = tickLyricClock(smooth, raw, true, now, "a");
  }
  // The blend is deliberately gentle (`delta * min(1, dt * 18)` per frame), so
  // the 40 ms correction is not fully absorbed after 12 frames. It must sit
  // strictly between where it started and the measured value.
  assert.ok(position > 10.04 && position < raw, `blend moved wrongly: ${position} vs ${raw}`);
  for (let i = 0; i < 60; i++) {
    now += 16;
    raw += 0.016;
    position = tickLyricClock(smooth, raw, true, now, "a");
  }
  // Each blended frame moves a fraction of the way; the step size is the
  // important property (no whip), and it must never overshoot the measurement.
  assert.ok(position > 10.04, `blend did not advance: ${position}`);
  const step = tickLyricClock(smooth, raw, true, now + 16, "a") - position;
  assert.ok(step > 0, "blend stalled");
  assert.ok(step < (raw - position) * 1.01, `blend overshot: step ${step}`);
  // And it keeps shrinking frame over frame (never stalls, never overshoots).
  const prev = position;
  const next = tickLyricClock(smooth, raw + 0.016, true, now + 16, "a");
  assert.ok(next > prev && next <= raw + 0.016, `blend stalled or overshot: ${prev} -> ${next}`);

  // Pause: exactly frozen, no drift over a second of frames.
  const paused = createLyricClock();
  assert.equal(tickLyricClock(paused, 12, true, 0, "a"), 12);
  assert.ok(tickLyricClock(paused, 12.016, true, 16, "a") > 12);
  const frozen = tickLyricClock(paused, 12.016, false, 32, "a");
  for (let i = 0; i < 60; i++) assert.equal(tickLyricClock(paused, 12.016, false, 48 + i * 16, "a"), frozen);
});

test("a new lyric line starts a fresh sync window", () => {
  const clock = createLyricClock();
  assert.equal(tickLyricClock(clock, 50, true, 0, "10"), 50);
  assert.equal(tickLyricClock(clock, 50.016, true, 16, "20"), 50.016, "new line must snap to its API position");
});

test("API word-timed boundaries stay inside ±16 ms", () => {
  const duration = END - START;
  const { froms, exact } = wordFractions(WORDS, START, END, SEGMENTS);
  assert.equal(exact, true);

  for (let i = 0; i < SEGMENTS.length; i++) {
    const at = SEGMENTS[i].at;
    assert.ok(Math.abs((at - START) / duration - froms[i]) < 1e-9, `word ${i} active-time drift`);

    if (i === 0) continue;
    assert.ok(pAt(i - 1, at - 0.016) < 1, `word ${i - 1} finished more than 16 ms early`);
    assert.ok(pAt(i - 1, at) >= 1 - 1e-9, `word ${i - 1} did not finish at word ${i}`);
    assert.ok(pAt(i, at - 0.016) <= 1e-9, `word ${i} started more than 16 ms early`);
    assert.ok(pAt(i, at + 0.016) > 0, `word ${i} started more than 16 ms late`);
  }

  assert.ok(pAt(WORDS.length - 1, END - 0.016) < 1, "last word finished early");
  assert.ok(pAt(WORDS.length - 1, END) >= 1 - 1e-9, "last word missed the line end");
});

test("line-timed fallback boundaries stay inside ±16 ms and end on time", () => {
  const duration = END - START;
  const { froms, exact } = wordFractions(WORDS, START, END, null);
  assert.equal(exact, false);

  for (let i = 1; i < WORDS.length; i++) {
    const boundary = START + froms[i] * duration;
    assert.ok(pAt(i - 1, boundary - 0.016, START, END, null) < 1, `fallback word ${i - 1} finished early`);
    assert.ok(pAt(i - 1, boundary, START, END, null) >= 1 - 1e-9, `fallback word ${i - 1} missed boundary`);
    assert.ok(pAt(i, boundary - 0.016, START, END, null) <= 1e-9, `fallback word ${i} started early`);
    assert.ok(pAt(i, boundary + 0.016, START, END, null) > 0, `fallback word ${i} started late`);
  }

  assert.ok(pAt(WORDS.length - 1, END - 0.016, START, END, null) < 1);
  assert.ok(pAt(WORDS.length - 1, END, START, END, null) >= 1 - 1e-9);
});

test("continuous fill follows measured word widths, not character counts", () => {
  const starts = [0, 0.12, 0.31, 0.46, 0.72, 0.88];
  const segments = timedSegments(TEXT, SEGMENTS);
  assert.ok(segments);

  for (let i = 1; i < segments.length; i++) {
    const at = segments[i].at;
    const before = continuousLineProgress(at - 0.016, START, END, segments, starts).lineP;
    const on = continuousLineProgress(at, START, END, segments, starts).lineP;
    const after = continuousLineProgress(at + 0.016, START, END, segments, starts).lineP;
    assert.ok(before < starts[i], `line edge arrived early at word ${i}`);
    assert.ok(Math.abs(on - starts[i]) < 1e-9, `line edge missed word ${i} start`);
    assert.ok(after > starts[i], `line edge arrived late at word ${i}`);
  }

  const edges = [START, START + 1.3, START + 2.7, END - 0.4, END - 0.016, END];
  let previous = -Infinity;
  for (const absolute of edges) {
    const { lineP } = continuousLineProgress(absolute, START, END, segments, starts);
    assert.ok(lineP >= previous - 1e-12, "continuous edge must never sweep backwards");
    previous = lineP;
  }
  assert.ok(Math.abs(continuousLineProgress(END, START, END, segments, starts).lineP - 1) < 1e-12);
});

test("continuous fallback reaches 1 exactly at the API line end", () => {
  const atEnd = continuousLineProgress(END, START, END, null, []);
  assert.equal(atEnd.lineP, 1);
  assert.equal(atEnd.overSec, 0);
  assert.ok(continuousLineProgress(END - 0.016, START, END, null, []).lineP < 1);
});
