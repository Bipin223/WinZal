import { createStore } from "./store";
import { settings } from "../settings/store";
import { fetchChangelog, updater, type ChangelogEntry, type UpdateHandle } from "../platform/services";

/*
 * Updates: check (anonymously, only the latest.json of the newest GitHub release), show the
 * version, download + install only on click. Signed: the app only installs updates with a
 * valid signature (key in tauri.conf.json → plugins.updater.pubkey).
 */

type Phase = "idle" | "checking" | "current" | "available" | "downloading" | "error";

export const POLICY_URL = "https://bipin223.github.io/WinZal/policy.json";
export const RELEASES_URL = "https://github.com/Bipin223/WinZal/releases/latest";

const AUTO_CHECK = !import.meta.env.DEV;

export const update = createStore<{
  current: string | null;
  phase: Phase;
  /** New version, if available. */
  version: string | null;
  progress: number;
  checkedAt: number | null;
  /** Changelog of the new version (all versions, filtered in the UI); null = not loaded. */
  notes: ChangelogEntry[] | null;
  /** True when this public build is discontinued (defaults to true in production sunset builds). */
  discontinued: boolean;
  /** True when the remote minVersion policy requires an update before continuing. */
  blocked: boolean;
  /** Optional message from docs/policy.json explaining why the app is disabled. */
  blockMessage: string | null;
}>({
  current: null,
  phase: "idle",
  version: null,
  progress: 0,
  checkedAt: null,
  notes: null,
  discontinued: AUTO_CHECK,
  blocked: false,
  blockMessage: null,
});

let found: UpdateHandle | null = null;

function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, "").split(/[-+]/)[0];
  if (!cleaned) return null;
  const parts = cleaned.split(".");
  if (parts.length < 1 || parts.length > 3) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return null;
    nums.push(Number(p));
  }
  return [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0];
}

/** Pure semver comparison: true strictly when `current` is older than `min`. Fails open on invalid input. */
export function isOlder(current: string, min: string): boolean {
  const cur = parseSemver(current);
  const req = parseSemver(min);
  if (!cur || !req) return false;
  for (let i = 0; i < 3; i++) {
    if (cur[i] !== req[i]) return cur[i] < req[i];
  }
  return false;
}

export async function checkForUpdate(autoInstall = false) {
  const phase = update.get().phase;
  if (phase === "checking" || phase === "downloading") return;
  update.set((s) => ({ ...s, phase: "checking" }));
  try {
    found = await updater.check();
    const version = found?.version ?? null;
    const known = update.get();
    update.set((s) => ({ ...s, phase: found ? "available" : "current", version, checkedAt: Date.now(), notes: version === known.version ? s.notes : null }));
    if (version && (version !== known.version || !known.notes)) {
      void fetchChangelog(version).then((notes) => update.get().version === version && update.set((s) => ({ ...s, notes })));
    }
    // Background checks can install after a short pause; manual checks wait for
    // the Install button so the changelog can be read first.
    if (found && autoInstall && settings.get().updates.install) {
      window.setTimeout(() => {
        if (update.get().phase === "available" && settings.get().updates.install) void installUpdate();
      }, 8_000);
    }
  } catch {
    found = null;
    update.set((s) => ({ ...s, phase: "error", checkedAt: Date.now() }));
  }
}

export async function installUpdate() {
  if (!found || update.get().phase !== "available") return;
  update.set((s) => ({ ...s, phase: "downloading", progress: 0 }));
  try {
    await found.install((progress) => update.set((s) => ({ ...s, progress })));
  } catch {
    update.set((s) => ({ ...s, phase: "error" }));
  }
}

const DAY = 24 * 60 * 60 * 1000;
const POLICY_INTERVAL = 6 * 60 * 60 * 1000;
const POLICY_TIMEOUT_MS = 6_000;

/**
 * Checks docs/policy.json on GitHub Pages for discontinued / minimum-version policy.
 * Skipped in dev builds. In production sunset builds, `discontinued` defaults to true
 * offline and can be re-enabled remotely by setting `"discontinued": false` in docs/policy.json.
 */
export async function checkVersionPolicy() {
  if (!AUTO_CHECK) return;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), POLICY_TIMEOUT_MS);
  try {
    const current = update.get().current ?? (await updater.current());
    if (!current) return;
    const res = await fetch(POLICY_URL, { cache: "no-store", signal: controller.signal });
    if (!res.ok) return;
    const data: unknown = await res.json();
    if (!data || typeof data !== "object") return;
    const obj = data as { discontinued?: unknown; minVersion?: unknown; message?: unknown };
    const discontinued = typeof obj.discontinued === "boolean" ? obj.discontinued : update.get().discontinued;
    const minVersion = typeof obj.minVersion === "string" ? obj.minVersion.trim() : "";
    const blocked = !discontinued && !!minVersion && isOlder(current, minVersion);
    const blockMessage = typeof obj.message === "string" && obj.message.trim() ? obj.message.trim() : null;
    update.set((s) => ({
      ...s,
      current,
      discontinued,
      blocked,
      blockMessage: discontinued || blocked ? blockMessage : null,
    }));
    if (blocked && update.get().phase === "idle") {
      void checkForUpdate(false);
    }
  } catch {
    // Keep current state on network failure.
  } finally {
    window.clearTimeout(timer);
  }
}

/** On start (slightly delayed to keep startup fast) and daily after that, if allowed. */
export function startUpdateWatch() {
  void updater.current().then((current) => update.set((s) => ({ ...s, current })));
  const auto = () => AUTO_CHECK && settings.get().updates.auto && void checkForUpdate(settings.get().updates.install);
  setTimeout(auto, 15_000);
  setInterval(auto, DAY);
  if (AUTO_CHECK) {
    setTimeout(() => void checkVersionPolicy(), 4_000);
    setInterval(() => void checkVersionPolicy(), POLICY_INTERVAL);
  }
}
