import { test } from "node:test";
import assert from "node:assert/strict";
import {
  continuousMask,
  continuousTargetPx,
  continuousWordCap,
  wordSweepMask,
  wordSweepSpec,
} from "../src/features/now-playing/lyricTiming.ts";

const WORDS = ["Hold", "the", "line", "through"];
const AT = [100.0, 100.7, 101.2, 101.6];
const END = 102.4;
const lastAt = (i: number) => (i + 1 < AT.length ? AT[i + 1] : END);
const cap = (i: number) => Math.min(0.68, Math.max(0.28, WORDS[i].length * 0.095 + 0.14));
const finishAt = (i: number) => AT[i] + Math.min(lastAt(i) - AT[i], cap(i));

test("T2a: word i starts exactly at its word.at, never early", () => {
  AT.forEach((at, i) => {
    assert.equal(wordSweepSpec(at - 0.016, at, lastAt(i), WORDS[i].length).rawP, 0, `word ${i} started early`);
    assert.equal(wordSweepSpec(at, at, lastAt(i), WORDS[i].length).rawP, 0, `word ${i} not zero on its timestamp`);
    assert.ok(wordSweepSpec(at + 0.016, at, lastAt(i), WORDS[i].length).rawP > 0, `word ${i} late`);
  });
});

test("T2b: word i finishes at its natural-cap time, never after the next word", () => {
  AT.forEach((at, i) => {
    const fin = finishAt(i);
    assert.ok(wordSweepSpec(fin - 0.016, at, lastAt(i), WORDS[i].length).rawP < 1, `word ${i} finished >16 ms early`);
    assert.ok(wordSweepSpec(fin, at, lastAt(i), WORDS[i].length).rawP >= 1 - 1e-9, `word ${i} not finished at its cap`);
    assert.ok(fin <= lastAt(i), `word ${i} overruns the next word`);
    const mid = wordSweepSpec(at + (lastAt(i) - at) / 2, at, lastAt(i), WORDS[i].length).eased;
    assert.ok(mid > 0 && mid < 1, `word ${i} mid-sweep easing out of range`);
  });
});

test("T2b2: the sweep always uses the natural cap, never the raw span", () => {
  assert.ok(Math.abs(wordSweepSpec(100, 100, 102.5, 4).sweepDur - 0.52) < 1e-9);
  assert.ok(Math.abs(wordSweepSpec(0, 0, 5, 1).sweepDur - 0.28) < 1e-9);
  assert.ok(Math.abs(wordSweepSpec(0, 0, 5, 40).sweepDur - 0.68) < 1e-9);
});

test("T2c: mask keyframes match the spec and never dim a finished word", () => {
  assert.equal(wordSweepMask(0), "linear-gradient(90deg, #000 0%, transparent 0%)");
  assert.equal(wordSweepMask(1), "none");
  assert.equal(wordSweepMask(0.5), "linear-gradient(90deg, #000 0%, #000 36.0%, transparent 54.0%)");
});

test("T3a: the edge sits exactly on each measured word x at its word.at", () => {
  const starts = [
    { at: 10.0, x: 0, length: 1 },
    { at: 10.6, x: 12, length: 1 },
    { at: 11.4, x: 20, length: 6 },
    { at: 12.4, x: 80, length: 1 },
  ];
  for (let i = 0; i < starts.length; i++) {
    const on = continuousTargetPx(starts[i].at, starts, 10.0, 13, 100);
    assert.ok(Math.abs(on - starts[i].x) < 1e-9, `word ${i}: edge at ${on}, expected ${starts[i].x}`);
  }
});

test("T3a2: the edge is monotonic and reaches the end past the text", () => {
  const starts = [{ at: 10, x: 0, length: 4 }, { at: 11, x: 60, length: 4 }];
  let last = -Infinity;
  for (let t = 10; t <= 13; t += 0.01) {
    const px = continuousTargetPx(t, starts, 10, 13, 100);
    assert.ok(px >= last - 1e-9, `edge went backwards at ${t.toFixed(2)}`);
    last = px;
  }
  assert.equal(continuousTargetPx(13, starts, 10, 13, 100), 116);
});

test("T3b2: natural cap clamps", () => {
  assert.equal(continuousWordCap(1), 0.26);
  assert.equal(continuousWordCap(40), 0.75);
  assert.ok(Math.abs(continuousWordCap(6) - 0.74) < 1e-9);
});

test("T3c: 16 px feather, none past the end", () => {
  assert.equal(continuousMask(120, 100), "none");
  assert.equal(continuousMask(50, 100), "linear-gradient(90deg, #000 0px, #000 34.0px, transparent 54.0px)");
  assert.equal(continuousMask(0, 100), "linear-gradient(90deg, #000 0px, #000 0.0px, transparent 4.0px)");
});
