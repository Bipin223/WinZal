import { test } from "node:test";
import assert from "node:assert/strict";
import { createLyricClock, tickLyricClock, LYRIC_CLOCK } from "../src/features/now-playing/lyricClock.ts";

const LINE = "100::Hold the line";

test("T1a: progress never rewinds under ±40 ms SMTC jitter", () => {
  const clock = createLyricClock();
  let seed = 0x1a2b3c4d;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  let reported = 100 + (rand() * 2 - 1) * 0.04;
  let lastReport = 0;
  let last = -Infinity;
  for (let frame = 0; frame < 60 * 10; frame++) {
    const now = (frame * 1000) / 60;
    if (now >= lastReport + 1000) {
      lastReport = now;
      reported = 100 + now / 1000 + (rand() * 2 - 1) * 0.04;
    }
    const measured = reported + (now - lastReport) / 1000;
    const smooth = tickLyricClock(clock, measured, true, now, LINE);
    assert.ok(smooth >= last, `rewound at frame ${frame}: ${smooth} < ${last}`);
    last = smooth;
  }
  // The hold must not accumulate drift either: it tracks real time closely.
  assert.ok(Math.abs(last - (100 + 10)) < 0.12, `drifted ${last - 110}s`);
});

test("T1b: a > 0.35 s seek snaps in one frame (both directions)", () => {
  const clock = createLyricClock();
  assert.equal(tickLyricClock(clock, 100, true, 0, LINE), 100);
  assert.equal(tickLyricClock(clock, 104, true, 16, LINE), 104, "forward seek must snap");
  assert.equal(tickLyricClock(clock, 99, true, 32, LINE), 99, "backward seek must snap");
});

test("T1b2: a small forward correction is blended, not jumped", () => {
  const clock = createLyricClock();
  tickLyricClock(clock, 100, true, 0, LINE);
  const next = tickLyricClock(clock, 100.3, true, 16, LINE);
  assert.ok(next > 100, "must move forward");
  assert.ok(next < 100.3, `0.3 s correction must not land in one 16 ms frame (got ${next})`);
  let last = 100;
  for (let i = 1; i <= 12; i++) {
    // The measured position advances with wall time; only the first frame is
    // ahead by the 0.3 s correction.
    const now = i * 16;
    const measured = 100 + 0.3 + (now - 16) / 1000;
    last = tickLyricClock(clock, measured, true, now, LINE);
  }
  assert.ok(last > 100.05, `barely moved (${last})`);
  assert.ok(last <= 100.3 + 0.2, `overshot (${last})`);
});

test("T1c: pause freezes exactly, no drift over a second", () => {
  const clock = createLyricClock();
  tickLyricClock(clock, 120, true, 0, LINE);
  tickLyricClock(clock, 120.016, true, 16, LINE);
  const frozen = tickLyricClock(clock, 120.016, false, 32, LINE);
  for (let i = 0; i < 60; i++) {
    assert.equal(tickLyricClock(clock, 120.016, false, 48 + i * 16, LINE), frozen);
  }
  assert.ok(tickLyricClock(clock, 120.4, true, 1200, LINE) > frozen, "resume must continue");
});

test("T1d: a new line (start or text change) resets the clock", () => {
  const clock = createLyricClock();
  tickLyricClock(clock, 100, true, 0, "100::first");
  assert.equal(tickLyricClock(clock, 104.5, true, 16, "104.5::second"), 104.5, "new start snaps");
  assert.equal(tickLyricClock(clock, 108, true, 32, "104.5::different text"), 108, "edited text snaps");
});

test("T1e: constants match the spec", () => {
  assert.equal(LYRIC_CLOCK.holdBack, 0.25);
  assert.equal(LYRIC_CLOCK.snap, 0.35);
  assert.equal(LYRIC_CLOCK.smoothRate, 18);
});
