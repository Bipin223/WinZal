import { createStore } from "../../lib/store";
import { fetchPrivacy, type PrivacyState } from "../../platform/services";
import { onCaptureToggle, onPresentationSet, onPresentationToggle, setCaptureHidden, trayPresentation } from "../../platform/native";
import { settings, updateSettings } from "../../settings/store";
import { notify } from "../../notifications/store";

/*
 * Mic/camera/screen use, polled once for the privacy dots and the presentation mode.
 * The red screen-recording dot is always active, so this poll runs for the whole
 * session; the native query is a few registry reads plus the OBS log tail.
 */
const POLL_MS = 1500;

export const privacy = createStore<PrivacyState>({ mic: false, camera: false, screen: false });

/** "Off for now" during an auto-detected recording; resets when the recording ends. */
const snoozed = createStore(false);

let poll: number | undefined;

function syncPolling() {
  if (poll !== undefined) return;
  const load = () =>
    void fetchPrivacy().then((next) => {
      const prev = privacy.get();
      if (prev.mic === next.mic && prev.camera === next.camera && prev.screen === next.screen) return;
      if (!next.screen) snoozed.set(false);
      privacy.set(next);
    });
  load();
  poll = window.setInterval(load, POLL_MS);
}
settings.subscribe(syncPolling);
syncPolling();

function isPresenting(manual: boolean, auto: boolean, screen: boolean, off: boolean): boolean {
  return manual || (auto && screen && !off);
}

/** Same rule as `usePresenting`, for non-React callers (tray/shortcut). */
export function presentingNow(): boolean {
  const { manual, auto } = settings.get().presentation;
  return isPresenting(manual, auto, privacy.get().screen, snoozed.get());
}

/** Global Ctrl+Alt+P and the tray item. */
export function startPresentationMode() {
  const sync = () => trayPresentation(presentingNow());
  onPresentationToggle(() => togglePresentation());
  onPresentationSet((on) => {
    if (presentingNow() !== on) togglePresentation();
  });
  settings.subscribe(sync);
  privacy.subscribe(sync);
  snoozed.subscribe(sync);
  sync();
}

/**
 * Windows capture exclusion: the notch stays visible to the user but OBS,
 * Snipping Tool and screen shares no longer record it. Ctrl+Alt+H toggles it.
 */
export function startCapturePrivacy() {
  let last: boolean | null = null;
  const sync = () => {
    const next = settings.get().presentation.hideCapture;
    if (next === last) return;
    last = next;
    setCaptureHidden(next);
  };
  onCaptureToggle(() => {
    const hideCapture = !settings.get().presentation.hideCapture;
    updateSettings((s) => ({ presentation: { ...s.presentation, hideCapture } }));
    notify({
      kind: "info",
      app: "WinZal",
      title: hideCapture ? "Hidden from screen capture" : "Visible in screen capture",
      body: hideCapture ? "OBS and screen shares won't record the notch." : "The notch will appear in recordings again.",
      color: hideCapture ? "#30d158" : "#0a84ff",
    });
  });
  settings.subscribe(sync);
  sync();
}

/**
 * Presentation mode: hides clipboard previews, balances and the vault.
 * On by hand, or automatically while the screen is recorded or shared.
 */
export function usePresenting(): boolean {
  const { manual, auto } = settings.use().presentation;
  const { screen } = privacy.use();
  const off = snoozed.use();
  return isPresenting(manual, auto, screen, off);
}

/** One switch for both cases: during an auto-detected recording "off" only lasts until it ends. */
export function togglePresentation() {
  const { manual, auto } = settings.get().presentation;
  const { screen } = privacy.get();
  if (isPresenting(manual, auto, screen, snoozed.get())) {
    if (manual) updateSettings((s) => ({ presentation: { ...s.presentation, manual: false } }));
    if (auto && screen) snoozed.set(true);
  } else {
    snoozed.set(false);
    updateSettings((s) => ({ presentation: { ...s.presentation, manual: true } }));
  }
}
