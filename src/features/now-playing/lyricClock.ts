/**
 * Monotonic visual playback clock for the lyric sweeps.
 *
 * Windows SMTC re-publishes `position` roughly once a second. `livePosition`
 * extrapolates between updates, but every refresh can step the measured result
 * a few milliseconds backwards or forwards. Feeding that straight into a sweep
 * makes the edge twitch on exactly the frame a word changes.
 *
 * Rules (spec):
 *   - measured < smooth by < 0.25 s  → hold `smooth` (SMTC backward jitter)
 *   - |measured - smooth| > 0.35 s   → snap (user seek / track change)
 *   - !playing                        → snap and freeze
 *   - otherwise                       → blend forward smoothly
 */
export const LYRIC_CLOCK = {
  /** Backwards drift under this is SMTC jitter: never rewind. */
  holdBack: 0.25,
  /** A jump beyond this in either direction is a seek: snap. */
  snap: 0.35,
  /** Exponential blend rate (`smooth += delta * min(1, dt * smoothRate)`). */
  smoothRate: 18,
  /** Longest frame step, so a stalled tab cannot fling the clock ahead. */
  maxStep: 0.25,
} as const;

export interface LyricClock {
  /** Last displayed position in seconds. */
  position: number;
  ready: boolean;
  lastNow: number;
  /** Identity of the line the clock was reset for (start + text). */
  lineKey: string | null;
}

export function createLyricClock(): LyricClock {
  return { position: 0, ready: false, lastNow: 0, lineKey: null };
}

/**
 * Advance the visual clock and return the smoothed song position.
 *
 * `raw` is the API position (`livePosition(np)`), `playing` the playback state,
 * `now` the `performance.now()` timebase and `lineKey` identifies the current
 * lyric line; a new key resets the clock.
 */
export function tickLyricClock(
  clock: LyricClock,
  raw: number,
  playing: boolean,
  now: number,
  lineKey: string,
): number {
  if (!clock.ready || clock.lineKey !== lineKey) {
    clock.position = raw;
    clock.ready = true;
    clock.lastNow = now;
    clock.lineKey = lineKey;
    return raw;
  }

  const dt = Math.min(LYRIC_CLOCK.maxStep, Math.max(0, (now - clock.lastNow) / 1000));
  clock.lastNow = now;

  // Paused: freeze exactly on the API position.
  if (!playing) {
    clock.position = raw;
    return raw;
  }

  const delta = raw - clock.position;

  // Backwards jitter: hold steady instead of stepping the sweep back.
  if (delta < 0 && delta > -LYRIC_CLOCK.holdBack) return clock.position;

  // A real seek (either direction) or a track/line change: snap.
  if (Math.abs(delta) > LYRIC_CLOCK.snap) {
    clock.position = raw;
    return raw;
  }

  // Small forward drift: blend it in over a few frames.
  clock.position += delta * Math.min(1, dt * LYRIC_CLOCK.smoothRate);
  return clock.position;
}
