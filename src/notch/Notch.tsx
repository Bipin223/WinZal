import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { AnimatePresence, animate, motion, useMotionValue, useMotionValueEvent, useTransform, type Transition } from "motion/react";
import { Drop, GearSix, Ghost, Lightning, PushPin } from "@phosphor-icons/react";
import { FocusMoonIcon } from "../ui/glyphs";
import { content, springs } from "../design/motion";
import { useNowPlaying } from "../platform/media";
import { uiFontFamily } from "../ui/font";
import { isNative, keyboardFocus, onNativeBlur, onNativeHover, onShortcut, onSilentExit, onTrayOpen, screenLuminance, setHitRect, setMemoryLow, setNotchHeight, setSilent } from "../platform/native";
import { PrivacyDots } from "../features/privacy/PrivacyDots";
import { FOCUS_CLICKS, focusMode, setFocusMode } from "./focus";
import { silentMode, setSilentMode } from "./silent";
import { useFpsHelper, useGamingLive } from "../features/system/gaming";
import { gamingMeasured, gamingWidth } from "../features/system/gamingOverlay";
import { useDragToMove } from "./drag";
import { LiveSlot, useLiveActivity } from "./live";
import { GamingSatellite } from "./GamingSatellite";
import { TimerSatellite } from "./TimerSatellite";
import { ActivitySwitch } from "./ActivitySwitch";
import { callView, useDiscordCall } from "../features/discord/store";
import { FlyoutLayer } from "./FlyoutLayer";
import { closeFlyout, flyout } from "./flyout";
import { notchCloseRequest, notchOpenRequest } from "./openRequest";
import { chargingPulse, lowBatteryPulse, useChargingWatch } from "./useChargingWatch";
import { NotificationLayer } from "../notifications/NotificationLayer";
import { notifications } from "../notifications/store";
import { DOCK_HEIGHT, HEADER_HEIGHT, geometry, openGeometry, type NotchGeometry } from "./geometry";
import { HeaderButton, headerSlot } from "./header";
import { ClockMeta, CompactClock } from "./ClockFace";
import { LiveRightInset, LiveSpread, ShapeHeight, ShapeWidth } from "./liveEdges";
import { RECORDING_EXTRA, RECORDING_INSET, RecordingBadge, useRecording } from "./recording";
import { sizeOverride } from "./size";
import { lyricsTextWidth } from "../features/now-playing/lyricsWidth";
import { DARK_SURFACE, LIGHT_SURFACE, isLightColor, useThemeLight } from "../features/appearance/theme";
import { NotchShape } from "./NotchShape";
import { drop } from "../platform/drop";
import { settings, updateSettings } from "../settings/store";
import { useUnseen } from "../lib/changelog";
import { nav, navigate } from "./nav";
import { checkForUpdate, installUpdate, RELEASES_URL, update } from "../lib/update";
import { systemControls } from "../platform/services";
import { findTab, settingsTab, tabs, type NotchTab } from "./tabs";
import { holdOpen, pinned, togglePin, useNotchState, type NotchStatus } from "./useNotchState";
import { t } from "../i18n";
import { useMinute } from "../lib/useMinute";
import { useBatteryStatus } from "../features/overview/battery";
import { BatteryMeter } from "../ui/BatteryMeter";
import { timer } from "../features/timer/store";

/** `#rrggbb` + alpha → `rgba(...)`; anything else is passed through untouched. */
function fillWithAlpha(hex: string, alpha: number): string {
  if (alpha >= 1) return hex;
  const match = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!match) return hex;
  const n = parseInt(match[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** If the notch was closed at most this long, it reopens on the last used tool. */
const RESUME_MS = 60_000;
/** Closed this long → lower WebView2's memory target. */
const MEMORY_LOW_AFTER_MS = 60_000;
/** Long idle: wake once in a while only to let the renderer release pages again. */
const MEMORY_LOW_REPEAT_MS = 5 * 60_000;
/** Compact the transparent window while closed; the open panel needs the full height. */
const OPEN_WINDOW_HEIGHT = 560;

export function Notch() {
  const { status, open, dismiss, toggle, onPointerEnter, onPointerLeave } = useNotchState();
  const focus = focusMode.use();
  const silent = silentMode.use();
  // A notification card replaces the closed pill for its lifetime; the pill
  // fades back as soon as the card is cleared.
  const noteVisible = notifications.use().length > 0;
  const hideForNote = noteVisible && status !== "open";
  const noteVisibleRef = useRef(false);
  noteVisibleRef.current = noteVisible;
  const handleEnter = useCallback(() => {
    // A native hover emitted just before set_silent(true) must not schedule a
    // delayed open; ghost mode wins until the user explicitly wakes it.
    if (silentMode.get()) return;
    if (!noteVisibleRef.current) onPointerEnter();
  }, [onPointerEnter]);
  const gamingLive = useGamingLive();
  useFpsHelper(gamingLive || silent);
  useChargingWatch();
  const measuredGamingWidth = gamingMeasured.use();
  const [measuredClockWidth, setMeasuredClockWidth] = useState(0);
  const [callTitleWidth, setCallTitleWidth] = useState(0);
  const clockRow = useRef<HTMLDivElement>(null);
  const { tools: toolSettings, display: displaySettings, appearance, gaming } = settings.use();
  const [backdropLum, setBackdropLum] = useState(0.5);
  const liquidDynamic = appearance.material === "liquid" && appearance.liquidDynamic;
  useEffect(() => {
    if (!liquidDynamic) {
      setBackdropLum(0.5);
      return;
    }
    let alive = true;
    const read = () =>
      void screenLuminance().then((value) => {
        if (alive) setBackdropLum(Math.min(1, Math.max(0, value)));
      });
    read();
    const id = window.setInterval(read, 3000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [liquidDynamic]);
  // Silent mode is the only ghost; game transparency reuses the Glass alpha (0.62).
  const ghostOpacity = silent && status !== "open" ? (appearance.ghostSolid ? 1 : 0.28) : 1;
  const liquidLevel = Math.min(100, Math.max(0, appearance.liquidIntensity)) / 100;
  // Dynamic mode adds its brightness shift and readability layer. Manual mode
  // is pure opacity: 0% is fully clear, 100% is fully solid.
  const liquidBase = appearance.liquidDynamic
    ? 0.04 + 0.76 * Math.pow(liquidLevel, 0.72)
    : liquidLevel;
  const liquidAlpha = appearance.liquidDynamic
    ? Math.min(0.86, Math.max(0.03, liquidBase + (backdropLum - 0.5) * 0.22))
    : liquidBase;
  const materialAlpha = appearance.material === "liquid" ? liquidAlpha : appearance.material === "glass" ? 0.62 : appearance.material === "dark" ? 0.82 : 1;
  // Gaming transparency used to pin Glass at 0.62. Liquid keeps its own
  // intensity (still capped at 0.62) so the game pill and satellites match.
  const notchAlpha = gaming.transparent && gamingLive
    ? appearance.material === "liquid" ? Math.min(materialAlpha, 0.62) : 0.62
    : materialAlpha;
  // Measured is the truth once the live row exists. The estimate is only for
  // the first paint; adding both kept a permanent dead gutter around the stats.
  const systemWidth = measuredGamingWidth > 0 ? measuredGamingWidth : gamingWidth(gaming);
  useEffect(() => {
    // Enabling ghost must close the panel and cancel any hover-delay timer;
    // otherwise a stale enter event can pop the notch open seconds later.
    if (silent) dismiss();
    setSilent(silent);
  }, [silent, status, dismiss]);
  useEffect(
    () =>
      onSilentExit(() => {
        // Same as the original focus mode: the triple-click only turns ghost
        // off. The notch stays closed; hovering can open it again normally.
        setSilentMode(false);
      }),
    [],
  );
  const light = useThemeLight();
  const floating = appearance.style === "windows";
  // Line as the normal closed look: hover and click work as usual, but nothing shows
  // while closed. Only a finished timer opens it into the notch, until dismissed.
  const timerState = timer.use();
  const timerDone = timerState.finished;
  const timerLive = timerState.endsAt !== null || timerDone;
  // Any live row (running or finished) fades out while the notch is open so it
  // cannot sit behind the tool view. A finished timer is the exception that
  // still keeps its live state (and satellite) ready for the next close.
  const timerShown = timerLive && status !== "open";
  const idleLine = displaySettings.idleStyle === "line";
  const alert = idleLine && timerDone;
  const visible = toolSettings.filter((t) => t.enabled).map((t) => findTab(t.id)).filter((t): t is NotchTab => !!t);
  const { tabId } = nav.use();
  // Hidden tool active (e.g. just disabled) → first visible one.
  const tab = tabId === settingsTab.id ? settingsTab : (visible.find((t) => t.id === tabId) ?? visible[0] ?? tabs[0]);
  const np = useNowPlaying();
  // The closed pill's battery capsule. One shared poll (see overview/battery).
  const clockBattery = useBatteryStatus();
  // The Discord pill uses the middle for the playing title; measure it so the
  // shape can grow to fit instead of truncating a movie name to a stub.
  useLayoutEffect(() => {
    const title = np?.isPlaying ? (np.title || np.artist) : "";
    if (!title) {
      setCallTitleWidth(0);
      return;
    }
    let cancelled = false;
    const family = uiFontFamily(appearance.uiFont);
    const measure = () => {
      if (cancelled) return;
      const ctx = document.createElement("canvas").getContext("2d");
      if (!ctx) return;
      ctx.font = `600 11px ${family}`;
      setCallTitleWidth(ctx.measureText(title).width);
    };
    // Set a first value immediately; the font promise can be slow or hang.
    measure();
    void document.fonts.load(`600 11px ${family}`).then(measure, measure);
    return () => {
      cancelled = true;
    };
  }, [np?.isPlaying, np?.title, np?.artist, appearance.uiFont]);
  const live = useLiveActivity();
  const call = useDiscordCall();
  const charge = chargingPulse.use();
  const low = lowBatteryPulse.use();
  const chargingView = charge.active && status !== "open" && !idleLine;
  const lowView = low.active && !chargingView && status !== "open" && !idleLine;
  // Both battery alerts use the same compact, background-free capsule.
  const alertView = chargingView || lowView;

  // Like the Dynamic Island: opening jumps to the running activity's tool,
  // but only after a pause. Closed briefly (copying a key, grabbing a file) → you
  // land where you were, e.g. in the settings.
  // Layout effect runs before paint → no frame with the old tab size.
  const prevStatus = useRef(status);
  const closedAt = useRef(0);
  // A target tool from the tray (settings entry) takes priority over the live activity.
  const trayTab = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (status === "open" && prevStatus.current !== "open") {
      const resumed = Date.now() - closedAt.current < RESUME_MS;
      if (trayTab.current) navigate(trayTab.current);
      // Gaming's live id is "system" (Hardware). Unlike music/timer/call,
      // opening while gaming should stay on the tab the user was last using
      // instead of jumping to Hardware.
      else if (!resumed && live.id && live.id !== "system" && visible.some((t) => t.id === live.id)) navigate(live.id);
      trayTab.current = null;
    }
    if (status !== "open" && prevStatus.current === "open") closedAt.current = Date.now();
    prevStatus.current = status;
  });

  useQuickDrop(status, open, dismiss);

  const override = sizeOverride.use();
  const size = override?.tabId === tab.id ? override : tab.size;
  // Live activity shown in the closed notch (the idle line only lets the timer alarm through).
  const shownLive = alertView ? null : idleLine ? (alert ? "timer" : null) : status === "open" ? null : live.id;
  // The closed clock is optional and appears when no live activity owns the pill.
  const clockWeather = appearance.clockWeather;
  // Lyrics only make sense when the media pill is visible.
  const lyricsPill = appearance.lyricsInPill && shownLive === "media";
  // The floating island shows the same live activity as the notch; the clock is
  // the fallback when nothing is live.
  const pillLive = shownLive;
  const prevLive = useRef<string | null>(pillLive);
  const liveEnded = prevLive.current !== null && !pillLive;
  useEffect(() => {
    prevLive.current = pillLive;
  });
  const clockPill = !alertView && clockWeather && !pillLive;
  // Measure the real clock row in the parent so date/day/weather toggles and
  // face changes resize the pill immediately, without a store subscription race.
  useLayoutEffect(() => {
    // While open the shape follows the tool size, so keep the last measured
    // clock width. Re-measuring during the closing spring would re-target the
    // width mid-flight (the visible clock/pill reposition).
    if (status === "open") return;
    if (!clockWeather || idleLine || alertView) {
      setMeasuredClockWidth(0);
      return;
    }
    const el = clockRow.current;
    if (!el) {
      setMeasuredClockWidth(0);
      return;
    }
    const report = () => setMeasuredClockWidth(Math.ceil(el.getBoundingClientRect().width + 24));
    const ro = new ResizeObserver(report);
    ro.observe(el);
    report();
    return () => ro.disconnect();
    // The battery capsule and the period/date/weather each change the row's width;
    // the observer covers them, and these keys cover a battery that appears or
    // disappears (no battery, or the toggle) before the node exists.
  }, [clockWeather, clockPill, alertView, idleLine, status, appearance.clockShowBattery, appearance.clockShowPeriod, appearance.clockShowDate, appearance.clockShowDay, appearance.clockShowWeather, appearance.clockClosedSize, clockBattery?.present, clockBattery?.percent]);
  // Screen recording gets its own chip at the right end of the closed pill.
  const { recording, since } = useRecording();
  const showRecording = recording && !idleLine && status !== "open" && !alertView;
  // Recording keeps the pill's dynamic left edge and extends only to the right.
  const recordingShift = showRecording ? RECORDING_EXTRA / 2 : 0;
  const rightInset = useMotionValue(0);
  useEffect(() => {
    const control = animate(rightInset, showRecording ? RECORDING_INSET : 0, springs.snappy);
    return () => control.stop();
  }, [showRecording, rightInset]);
  // The idle line never passes through the small notch: line → slightly bigger line on
  // hover → open, and straight back to the line on close.
  const lineIdle = idleLine && !alert;
  const lineView = lineIdle && status !== "open";
  const linePeek = status === "peek";
  const lineHeight = appearance.lineThickness + (linePeek ? 2 : 0);
  const baseShape = lineView
    ? {
        ...(linePeek ? geometry.linePeek : geometry.line),
        w: appearance.lineWidth + (linePeek ? 16 : 0),
        h: lineHeight,
        r: lineHeight / 2,
      }
    : shapeFor(status, pillLive, size, systemWidth);
  const customIsland = !lineView && status !== "open";
  // Gaming owns its width: it is measured from the live row. The island width
  // setting is optional extra air, never a subtraction, so it cannot clip or
  // leave a permanent gap when set to 0.
  const gamingPill = !lineView && status !== "open" && pillLive === "system";
  const extraWidth = Math.max(0, appearance.islandWidth);
  const sizedShape = customIsland
    ? {
        ...baseShape,
        w: Math.max(80, baseShape.w + (lyricsPill || gamingPill ? 0 : extraWidth)),
        h: lyricsPill ? appearance.lyricsPillHeight : appearance.islandHeight,
      }
    : baseShape;
  const tightHit = lineView;
  // A separate top-left switcher: it stays put while the notch opens, peeks or
  // shows an alert. Only ghost/line mode (where the whole UI steps back) hides it.
  const finalShape = floating
    ? {
        ...sizedShape,
        ear: 0,
        // Keep the resting island tight: just the clock and the weather.
        w:
          floating && clockPill && status !== "open" && !tightHit
            ? Math.min(sizedShape.w, status === "peek" ? 222 + appearance.islandWidth : 206 + appearance.islandWidth)
            : sizedShape.w,
      }
    : sizedShape;
  const topPad = floating && !tightHit ? 8 : 0;
  const sticky = useStickyHitZone(status, size.h);
  const lyricWidth = lyricsTextWidth.use();
  const clockExtra = clockPill && !idleLine && status !== "open" ? Math.max(0, (appearance.clockClosedSize - 13) * 5) : 0;
  // Grow or shrink to the line, with three levels of breathing room. `normal`
  // is the text-fit width; compact caps long lines, long adds extra air.
  const lyricPill = appearance.lyricsInPill && pillLive === "media" && !idleLine && status !== "open";
  const lyricTarget = !lyricPill || lyricWidth <= 0
    ? 0
    : appearance.lyricsPillAuto
      ? Math.max(appearance.lyricsPillMinWidth, Math.min(appearance.lyricsPillLength, lyricWidth + (appearance.lyricsVisualizer ? 108 : 78)))
      : appearance.lyricsPillLength;
  const lyricsExtra = lyricTarget > 0 ? Math.min(360, Math.max(0, lyricTarget - geometry.live.w)) : 0;
  // Call + playing media: the Discord pill shows the title between the server
  // icon and the mute/equalizer. Only the part that exceeds the base middle
  // opening adds width, so short titles keep the pill compact.
  const callTitleExtra =
    pillLive === "discord" && np?.isPlaying && callTitleWidth > 0
      ? Math.min(360, Math.max(0, callTitleWidth - 205 - extraWidth))
      : 0;

  // The row is measured from the real clock face. The shape is exactly that
  // text plus 24 px (12 px per side) and optional Extra width; toggling date,
  // day or weather off shrinks it immediately instead of keeping a fixed floor.
  // The 76 px minimum started as a flash guard for a bare "9:41"; it must stay
  // under the smallest real row (time + battery badge ≈ 78 px), or the first
  // frame - before the row is measured - clips the badge's right edge.
  const clockContent = measuredClockWidth > 0 ? measuredClockWidth : 206 + clockExtra;
  const clockShapeWidth =
    Math.min(740, Math.max(70, clockContent + extraWidth + (status === "peek" ? 16 : 0))) +
    (showRecording ? RECORDING_EXTRA : 0);
  // Battery alerts get their own compact capsule instead of the resting pill.
  const CAPSULE_PILL_W = 112;
  const restingWidth =
    clockPill && status !== "open"
      ? clockShapeWidth
      : finalShape.w + (showRecording ? RECORDING_EXTRA : 0) + lyricsExtra + callTitleExtra;
  const displayShape = alertView
    ? { ...finalShape, w: CAPSULE_PILL_W, h: 30, r: 15, ear: 0 }
    : { ...finalShape, w: restingWidth };
  // Gaming stats own the pill; a playing track gets its own little island instead.
  const gamingSatellite =
    pillLive === "system" && !!np?.isPlaying && appearance.musicInPill && !idleLine && status !== "open";
  // A running timer gets its own circle on the right whenever another live
  // activity owns the main pill (gaming, call, music).
  const timerSatellite =
    timerShown && !idleLine && !alertView && pillLive !== "timer";
  // Call + music: a circular switch shows the other activity. It sits first on
  // the right; the timer moves one slot further right when both are present.
  const canSwap = !!call && !!np?.isPlaying && appearance.musicInPill;
  const switchKind: "music" | "call" | null = canSwap
    ? pillLive === "discord"
      ? "music"
      : pillLive === "media"
        ? "call"
        : null
    : null;
  const switchSatellite = !!switchKind && !idleLine && status !== "open";
  const timerShift = switchSatellite ? 40 : 0;
  const surface = appearance.theme === "custom" ? appearance.themeColor : light ? LIGHT_SURFACE : DARK_SURFACE;
  const surfaceLight = isLightColor(surface);
  // Dynamic mode also protects the text: as the glass gets clearer, a soft
  // content scrim fades in so labels never sit directly on bright desktop.
  const readableGuard =
    appearance.material === "liquid" && appearance.liquidDynamic
      ? Math.max(0, 1 - Math.min(100, appearance.liquidIntensity) / 45) * 0.3
      : 0;
  const transition = useTransitionFor(status, displayShape, lyricTarget > 0 || callTitleExtra > 0, liveEnded);

  // Click outside closes (in the browser the fake desktop, in Tauri the window blur).
  const hitRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target;
      const inNotch = !!hitRef.current?.contains(target as Node);
      // Flyouts and notification cards are their own hit surfaces. Clicking them
      // must never close them or the notch behind them.
      if (
        target instanceof Element &&
        target.closest("[data-flyout-hit], [data-notification-hit]")
      ) {
        return;
      }
      // A button that owns a flyout must receive the click itself; closing the
      // panel here first made "click again to close" close and instantly reopen.
      if (target instanceof Element && target.closest("[data-flyout-toggle]")) return;
      if (inNotch) {
        if (target instanceof Element && target.closest("[data-edge-drag]")) return;
        // Clicking the expanded notch closes the attached panel but keeps the
        // notch open. The panel itself is excluded above, so clicking inside it
        // never closes it.
        if (flyout.get().kind !== null) closeFlyout();
        return;
      }
      if (flyout.get().kind !== null) closeFlyout();
      dismiss();
    };
    window.addEventListener("pointerdown", onDown);
    const offBlur = onNativeBlur(dismiss);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      offBlur();
    };
  }, [dismiss]);

  // Attached panels belong to the tool that opened them.
  useEffect(() => {
    closeFlyout();
  }, [tab.id]);

  // An attached panel only makes sense while the notch is open.
  useEffect(() => {
    if (status !== "open" && flyout.get().kind !== null) closeFlyout();
  }, [status]);

  const drag = useDragToMove(status);
  useNativeBridge(hitRef, handleEnter, onPointerLeave, hideForNote, drag.offset);


  // Three quick clicks toggle Windows Do Not Disturb.
  const onClick = (e: React.MouseEvent) => {
    if (drag.moved()) return;
    if (e.detail >= FOCUS_CLICKS && !isInteractive(e.target)) return setFocusMode(!focus);
    if (status !== "open") open();
  };

  // Shortcut: opening takes focus (Esc, typing), closing gives it back.
  useEffect(() => onShortcut(() => toggle() === "open" && keyboardFocus(true)), [toggle]);
  // A downward drag on a notification asks the notch to open.
  useEffect(() => notchOpenRequest.subscribe(() => open()), [open]);
  useEffect(() => notchCloseRequest.subscribe(dismiss), [dismiss]);
  useEffect(
    () =>
      onTrayOpen((tab) => {
        // Only remember it while opening, otherwise it would stick for the next open.
        trayTab.current = status === "open" ? null : tab;
        if (tab) navigate(tab);
        open();
        keyboardFocus(true);
      }),
    [open, status],
  );
  useEffect(() => {
    if (status === "closed") keyboardFocus(false);
  }, [status]);

  // A 1260×560 transparent always-on-top window is far more compositor work
  // than the closed pill. Keep only the top 120 px while closed and expand for
  // the open panel.
  // Keep the transparent click-through window at a fixed height (like L4-Notchbar)
  // so opening/closing never triggers Win32 WM_SIZE / WebView2 swapchain reallocation jitter.
  useEffect(() => {
    if (!isNative) return;
    setNotchHeight(OPEN_WINDOW_HEIGHT);
  }, []);

  // After a minute closed, let WebView2 lower its memory target; the first
  // hover/peek restores normal before the notch opens, so paging stays hidden.
  // Do not trim the working set while the panel is open: paging out live
  // compositor pages was the only source of periodic hitches.
  useEffect(() => {
    if (status !== "closed" || gamingLive) {
      setMemoryLow(false);
      return;
    }
    let repeat: number | undefined;
    const id = window.setTimeout(() => {
      setMemoryLow(true);
      // A long-running closed notch should return to the low floor even after
      // small background touches; doing this while closed keeps it invisible.
      repeat = window.setInterval(() => setMemoryLow(true), MEMORY_LOW_REPEAT_MS);
    }, MEMORY_LOW_AFTER_MS);
    return () => {
      window.clearTimeout(id);
      if (repeat !== undefined) window.clearInterval(repeat);
      setMemoryLow(false);
    };
  }, [status, gamingLive]);

  // 1–9 switches tools while open and not typing.
  useEffect(() => {
    if (status !== "open") return;
    const onKey = (e: KeyboardEvent) => {
      if (isTextField(e.target) || e.ctrlKey || e.altKey || e.metaKey) return;
      const tab = visible[Number(e.key) - 1];
      if (tab) navigate(tab.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [status, visible]);

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center transition-opacity duration-200"
      data-surface={surfaceLight ? "light" : "dark"}
      data-material={appearance.material}
      data-readable={readableGuard > 0.01 ? "true" : "false"}
      // In the browser the notch moves inside the window; natively the whole window moves (display.rs).
      style={{
        ["--accent" as string]: appearance.accent === "auto" ? np?.accent : appearance.accent,
        // Battery alerts are their own glass capsule: no notch body behind them.
        ["--color-notch" as string]: alertView ? "transparent" : fillWithAlpha(surface, notchAlpha),
      }}
    >
      {/* Hit zone: bigger than the visible shape (Fitts) and flush with the top edge. */}
      <div
        ref={hitRef}
        data-notch-hit
        // The line is meant to stay out of the way: only a hair of extra hit zone, so
        // the cursor has to be on it (the normal notch gets the generous Fitts margin).
        className={`${hideForNote ? "pointer-events-none" : "pointer-events-auto"} ${tightHit ? "px-1 pb-1" : "px-4 pb-3"}`}
        style={{
          minHeight: sticky.minHeight,
          paddingTop: topPad,
          cursor: drag.dragging ? "grabbing" : undefined,
          transform: `translateX(${drag.offset}px)`,
        }}
        onPointerMove={sticky.onPointerMove}
        onPointerDown={drag.onPointerDown}
        // In Tauri, hover comes from the Rust poll (useNativeBridge), not the DOM.
        onPointerEnter={isNative ? undefined : handleEnter}
        onPointerLeave={isNative ? undefined : onPointerLeave}
        onClick={onClick}
      >
        <motion.div
          className="relative"
          animate={{
            x: (appearance.dragAnimation ? drag.lag : 0) + recordingShift,
            scaleX: appearance.dragAnimation ? 1 + Math.abs(drag.lag) / 500 : 1,
            scaleY: appearance.dragAnimation ? 1 - Math.abs(drag.lag) / 1600 : 1,
          }}
          transition={springs.peek}
          style={{
            transformOrigin: "50% 0%",
            opacity: hideForNote ? 0 : ghostOpacity,
            pointerEvents: hideForNote ? "none" : undefined,
            transition: "opacity 220ms ease",
          }}
        >
        <NotchShape
          geometry={displayShape}
          transition={transition}
          elevated={status === "open"}
          floating={alertView ? true : floating}
          liquid={alertView ? false : appearance.material === "liquid"}
          scrim={alertView ? 0 : readableGuard}
          scrimLight={surfaceLight}
        >
          <LiveRightInset.Provider value={rightInset}>
            <LiveSlot id={status === "open" ? null : pillLive} recording={showRecording} extra={lyricsExtra} callExtra={callTitleExtra} widthExtra={lyricsPill ? 0 : appearance.islandWidth} height={lyricsPill ? appearance.lyricsPillHeight : appearance.islandHeight} systemWidth={systemWidth} restWidth={displayShape.w} />
          </LiveRightInset.Provider>
          {!alertView && clockWeather && !idleLine && (
            <ClosedClock
              rowRef={clockRow}
              height={appearance.islandHeight}
              visible={!pillLive && status !== "open"}
              shiftX={recordingShift}
            />
          )}
          <AnimatePresence>
            {chargingView && <ChargingPulse key="charging" percent={charge.percent} />}
            {lowView && <ChargingPulse key="low" percent={low.percent} tone="low" />}
          </AnimatePresence>
          {!idleLine && !alertView && (
            <PrivacyDots
              hideScreen={showRecording || (status === "open" && tab.id === "recording")}
            />
          )}
          <AnimatePresence>
            {showRecording && (
              <RecordingBadge key="recording" since={since} top={displayShape.h / 2} className="absolute right-2 -translate-y-1/2" />
            )}
          </AnimatePresence>

          {!alertView && (
            <OpenPanel key="open" width={size.w} height={size.h} closedH={appearance.islandHeight} status={status}>
              <Header
                title={t(tab.label)}
                onDragStart={drag.onPointerDown}
                onSilent={() => {
                  const next = !silentMode.get();
                  setSilentMode(next);
                  if (next) dismiss();
                }}
              />
              <div className="relative min-h-0 flex-1 overflow-clip">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.div
                    key={tab.id}
                    className="absolute inset-0"
                    initial={{ opacity: 0, transform: "translateY(2px)" }}
                    animate={{ opacity: 1, transform: "translateY(0px)", transition: content.enter }}
                    exit={{ opacity: 0, transform: "translateY(-2px)", transition: content.exit }}
                  >
                    <tab.View />
                  </motion.div>
                </AnimatePresence>
              </div>
              <Dock tabs={visible} activeId={tab.id} />
              <AppDisabledOverlay />
            </OpenPanel>
          )}
        </NotchShape>
        {lineView && (
          <span aria-hidden className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            <motion.span
              className="block rounded-full"
              style={{
                width: 8,
                height: Math.max(2, lineHeight),
                background: "#ffd60a",
                boxShadow: "0 0 12px 2px rgb(255 214 10 / 0.55)",
              }}
              initial={false}
              animate={{ opacity: linePeek ? 1 : 0.55, scaleX: linePeek ? 1.8 : 1 }}
              transition={springs.snappy}
            />
          </span>
        )}
        {/* Endpoint grips: the notch can be moved even while an attached panel
            or satellite extends it. A click on the panel closes the panel; this
            grip keeps it open and drags the whole assembly. */}
        {!lineView && (
          <>
            <div
              aria-hidden
              data-drag-handle
              data-edge-drag
              className="pointer-events-auto absolute inset-y-0 left-0 z-20 w-1.5 cursor-default"
            />
            <div
              aria-hidden
              data-drag-handle
              data-edge-drag
              className="pointer-events-auto absolute inset-y-0 right-0 z-20 w-1.5 cursor-default"
            />
          </>
        )}
        <GamingSatellite show={gamingSatellite} playing={!!np?.isPlaying} floating={floating} center={displayShape.h / 2} liquid={appearance.material === "liquid"} />
        <ActivitySwitch
          show={switchSatellite}
          kind={switchKind}
          onSwitch={() => callView.set(switchKind === "music" ? "music" : "call")}
          floating={floating}
          center={displayShape.h / 2}
          liquid={appearance.material === "liquid"}
        />
        <TimerSatellite
          show={timerSatellite}
          floating={floating}
          shift={timerShift}
          center={displayShape.h / 2}
          liquid={appearance.material === "liquid"}
          onOpen={() => {
            navigate("timer");
            open();
            keyboardFocus(true);
          }}
        />
        <FlyoutLayer />
        </motion.div>
      </div>
      <NotificationLayer />
    </div>
  );
}

/**
 * Battery alert: a compact liquid-glass capsule whose liquid rises to the
 * battery level while the notch is closed. Green when charging, red when low.
 */
function ChargingPulse({ percent, tone = "charging" }: { percent: number; tone?: "charging" | "low" }) {
  const lowAlert = tone === "low";
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  const fill = lowAlert
    ? "bg-[linear-gradient(180deg,#ff8a80_0%,#ff453a_42%,#b3231b_100%)]"
    : "bg-[linear-gradient(180deg,#7cf29d_0%,#30d158_42%,#159a3f_100%)]";
  const glow = lowAlert
    ? "shadow-[0_0_18px_-4px_rgb(255_69_58/0.65)]"
    : "shadow-[0_0_18px_-4px_rgb(48_209_88/0.65)]";
  return (
    <motion.div
      className="absolute inset-0 flex items-center justify-center"
      initial={{ opacity: 0, scale: 0.88, y: 2 }}
      animate={{ opacity: 1, scale: 1, y: 0, transition: springs.open }}
      exit={{ opacity: 0, scale: 0.94, y: -2, transition: springs.close }}
      style={{ transformOrigin: "50% 50%", willChange: "transform, opacity" }}
      role="status"
      aria-label={`${lowAlert ? t("Battery low") : t("Charging")} ${value}%`}
    >
      <div className={`liquid-glass relative h-full w-full overflow-hidden rounded-full ${glow}`}>
        {/* The height is the level; the moving crest makes it read as liquid. */}
        <motion.div
          className="absolute inset-x-0 bottom-0"
          initial={{ height: "6%" }}
          animate={{ height: `${Math.max(8, value)}%` }}
          transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className={`absolute inset-0 ${fill}`} />
          {/* Two crests at different speeds: the liquid reads as moving, not a bar. */}
          <svg
            aria-hidden
            className="charging-wave-slow absolute -top-[8px] left-0 h-[10px] w-[200%]"
            viewBox="0 0 16 10"
            preserveAspectRatio="none"
          >
            <path
              d="M0 5 Q 1 1 2 5 T 4 5 T 6 5 T 8 5 T 10 5 T 12 5 T 14 5 T 16 5 V 10 H 0 Z"
              fill={lowAlert ? "rgb(255 150 150 / 0.3)" : "rgb(120 255 160 / 0.3)"}
            />
          </svg>
          <svg
            aria-hidden
            className="charging-wave absolute -top-[5px] left-0 h-[9px] w-[200%]"
            viewBox="0 0 16 9"
            preserveAspectRatio="none"
          >
            <path
              d="M0 4.5 Q 1 0.5 2 4.5 T 4 4.5 T 6 4.5 T 8 4.5 T 10 4.5 T 12 4.5 T 14 4.5 T 16 4.5 V 9 H 0 Z"
              fill={lowAlert ? "rgb(255 235 235 / 0.5)" : "rgb(235 255 242 / 0.45)"}
            />
          </svg>
        </motion.div>
        {/* Specular sheen over the glass, above the liquid line. */}
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-1 top-[1px] h-[9px] rounded-full bg-gradient-to-b from-white/35 to-transparent"
        />
        <span className="relative z-10 flex items-center justify-center gap-1 text-[12.5px] font-semibold tracking-[-0.01em] text-white drop-shadow-[0_1px_1px_rgb(0_0_0/0.45)]">
          {!lowAlert && <Lightning size={10} weight="fill" className="text-[#e4ffea]" />}
          {value}%
        </span>
      </div>
    </motion.div>
  );
}

/** Windows-island style: the selected clock face in the floating closed pill. */
function ClosedClock({
  rowRef,
  height,
  visible = true,
  shiftX = 0,
}: {
  rowRef: RefObject<HTMLDivElement | null>;
  /** Resting closed height. Anchoring to this instead of inset-0 keeps the clock
   *  at its final spot while the notch springs open/closed around it. */
  height: number;
  /** False while any live activity owns the pill (music/lyrics, call, gaming,
   *  timer) or while the notch is open: the row is then not rendered at all, so
   *  nothing can print through that pill's content. */
  visible?: boolean;
  shiftX?: number;
}) {
  const now = useMinute();
  const appearance = settings.use().appearance;
  const size = appearance.clockClosedSize;
  const smallSize = Math.max(8, Math.round(size * 0.66));
  // The reference pill reads "11:58 PM  Tue · 8 Dec  21°  78": one-line faces
  // draw the period right after the time (see CompactClock), the whole row then
  // shares the clock's baseline, and the battery capsule sits at its end.
  // Clock-only mode: no date/day/weather. In that minimal state the period is
  // hidden too, so the pill can shrink to just the time.
  const extras = appearance.clockShowWeather || appearance.clockShowDate || appearance.clockShowDay;
  // Desktop PCs report no battery: never draw a fake empty capsule there.
  const battery = useBatteryStatus();
  const showBattery = appearance.clockShowBattery && !!battery?.present;
  // The clock row is the closed pill's content: lay it out at the closed pill's
  // own width (the shape's own spring-animated width) instead of stretching
  // inside the open panel. It also follows the pill's dynamic left edge when a
  // lyric line widens the island (LiveSpread), like the live activity does.
  const shapeWidth = useContext(ShapeWidth);
  const spread = useContext(LiveSpread);
  const closedWidth = useTransform([shapeWidth, spread], ([w, s]: number[]) => Math.max(70, w - 2 * s - 2));
  // Nothing else owns the row when `visible`, so the clock exists only then.
  if (!visible) return null;
  return (
    <motion.div
      aria-hidden={!visible}
      className="pointer-events-none absolute bottom-0 left-1/2 flex -translate-x-1/2 items-center justify-center overflow-clip px-1"
      style={{ height, width: closedWidth }}
      initial={false}
      animate={{ x: -shiftX }}
      transition={springs.snappy}
    >
      {/* One shared baseline: time, period, date/weather and the battery capsule
          all sit on the clock's baseline, like the reference pill. (A baseline
          aligned item with no text of its own rests on its bottom edge, which is
          why the capsule needs no manual offset.) */}
      <div
        ref={rowRef}
        className="flex w-max shrink-0 items-baseline gap-2 whitespace-nowrap"
        style={{ fontWeight: appearance.clockClosedWeight }}
      >
        <span className="flex min-w-0 items-baseline gap-1">
          <span className="min-w-0 overflow-hidden tabular leading-none text-label" style={{ fontSize: `${size}px` }}>
            <CompactClock
              style={appearance.clockStyle}
              now={now}
              size={size}
              height={appearance.islandHeight}
            />
          </span>
        </span>
        {extras && (
          <span
            className="flex shrink-0 items-baseline whitespace-nowrap text-label-3 leading-none"
            style={{ fontSize: `${smallSize}px` }}
          >
            <ClockMeta now={now} compact />
          </span>
        )}
        {showBattery && battery && (
          // Bolt outside the capsule, right of the terminal: the number keeps the
          // whole capsule so digits never get squeezed.
          <span className="flex shrink-0 items-center gap-[2px] self-center">
            <BatteryMeter
              percent={battery.percent}
              charging={battery.charging}
              plugged={battery.plugged}
              saver={battery.saver}
              size="xs"
              tone="default"
              showBolt={false}
            />
            {(battery.charging || battery.plugged) && (
              <Lightning size={9} weight="fill" className="text-label-2" aria-hidden />
            )}
          </span>
        )}
      </div>
    </motion.div>
  );
}

/** Header: tool title on the left, actions + pin on the right. The middle (camera) stays free. */
function Header({ title, onDragStart, onSilent }: { title: string; onDragStart: (e: React.PointerEvent) => void; onSilent: () => void }) {
  const isPinned = pinned.use();
  const focus = focusMode.use();
  const silent = silentMode.use();
  const liquidGlass = settings.use().appearance.material === "liquid";
  const toggleLiquidGlass = () =>
    updateSettings((cur) => ({
      appearance: { ...cur.appearance, material: cur.appearance.material === "liquid" ? "solid" : "liquid" },
    }));
  return (
    // Empty header space = drag handle.
    <div data-drag-handle onPointerDown={onDragStart} className="flex shrink-0 items-center justify-between gap-3 pr-3 pl-5" style={{ height: HEADER_HEIGHT + 4 }}>
      <div className="relative min-w-0 flex-1">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.h2
            key={title}
            className="truncate text-title"
            initial={{ opacity: 0, filter: "blur(4px)" }}
            animate={{ opacity: 1, filter: "blur(0px)", transition: content.enter }}
            exit={{ opacity: 0, filter: "blur(4px)", transition: content.exit }}
          >
            {title}
          </motion.h2>
        </AnimatePresence>
      </div>
      <div className="flex items-center gap-1">
        {/* Tools render here via <HeaderActions> (src/notch/header.tsx). The grid stacks old and new during a switch.
            It used to be a 30 px column (one icon wide), so a wider action such as the
            Overview battery overflowed left over the title and clock. A flex child with
            no width cap reserves exactly the widest action and pushes nothing sideways. */}
        <div ref={(el) => headerSlot.set(el)} className="flex shrink-0 items-center" />
        <HeaderButton
          label={silent ? t("Silent mode off") : t("Silent mode")}
          active={silent}
          onClick={onSilent}
        >
          <Ghost size={14} weight={silent ? "fill" : "bold"} />
        </HeaderButton>
        <HeaderButton
          label={liquidGlass ? t("Liquid Glass off") : t("Liquid Glass")}
          active={liquidGlass}
          onClick={toggleLiquidGlass}
        >
          <Drop size={14} weight={liquidGlass ? "fill" : "bold"} />
        </HeaderButton>
        <HeaderButton
          label={focus ? t("Turn off do not disturb") : t("Do not disturb")}
          active={focus}
          onClick={() => setFocusMode(!focus)}
        >
          <FocusMoonIcon size={14} />
        </HeaderButton>
        <HeaderButton label={isPinned ? t("Unpin") : t("Keep open")} active={isPinned} onClick={togglePin}>
          <PushPin size={14} weight={isPinned ? "fill" : "bold"} />
        </HeaderButton>
      </div>
    </div>
  );
}

/** Tool bar at the bottom (like OmniNotch). The gear at the end toggles between settings and the last tool. */
function Dock({ tabs, activeId }: { tabs: NotchTab[]; activeId: string }) {
  const lastTool = useRef(tabs[0]?.id);
  if (activeId !== settingsTab.id) lastTool.current = activeId;
  const inSettings = activeId === settingsTab.id;
  const updateReady = update.use().phase === "available";
  // Dot on the gear = update ready or unseen changes → jump straight to that section.
  const unseen = useUnseen().length > 0;
  const badge = updateReady || unseen;

  return (
    <div className="flex shrink-0 items-start justify-center gap-0.5 px-4 pt-1" style={{ height: DOCK_HEIGHT }}>
      {tabs.map((tab) => (
        <DockButton key={tab.id} label={t(tab.label)} icon={tab.icon} active={tab.id === activeId} onClick={() => navigate(tab.id)} />
      ))}
      <span aria-hidden className="mx-1.5 mt-2 h-4 w-px bg-separator" />
      <DockButton
        label={t(settingsTab.label)}
        icon={GearSix}
        active={inSettings}
        badge={badge}
        onClick={() => (inSettings ? navigate(lastTool.current ?? tabs[0].id) : navigate(settingsTab.id, badge ? "updates" : null))}
      />
    </div>
  );
}

function DockButton(props: { label: string; icon: NotchTab["icon"]; active: boolean; onClick: () => void; badge?: boolean }) {
  const I = props.icon;
  return (
    <button
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      className={`pressable relative flex h-8 w-8 items-center justify-center rounded-[10px] ${
        props.active ? "text-label" : "text-label-3 hover:text-label-2"
      }`}
    >
      {props.active && <motion.span layoutId="dock-pill" className="absolute inset-0 rounded-[10px] bg-fill-2" transition={springs.snappy} />}
      <I
        size={16}
        weight={props.active ? "fill" : "bold"}
        className="relative"
      />
      {/* Badge dot (e.g. update available) at the icon's top right. */}
      <AnimatePresence>
        {props.badge && (
          <motion.span
            className="absolute top-1 right-1 size-[7px] rounded-full bg-link ring-2 ring-notch"
            initial={{ opacity: 0, transform: "scale(0.9)" }}
            animate={{ opacity: 1, transform: "scale(1)" }}
            exit={{ opacity: 0, transform: "scale(0.9)" }}
            transition={springs.snappy}
          />
        )}
      </AnimatePresence>
    </button>
  );
}

/**
 * With the dock at the bottom, a shorter tool moves it up, so the cursor would
 * suddenly be outside and the notch would close. So the hit zone only shrinks
 * once the cursor is back over the shape (or the notch closes).
 * Applies natively too: Rust gets this zone's rectangle.
 */
function useStickyHitZone(status: NotchStatus, height: number) {
  const [minHeight, setMinHeight] = useState<number | undefined>(undefined);
  const prev = useRef(height);
  useLayoutEffect(() => {
    if (status !== "open") setMinHeight(undefined);
    else if (height < prev.current) {
      const from = prev.current + HIT_PAD_BOTTOM;
      setMinHeight((m) => Math.max(m ?? 0, from));
    }
    prev.current = height;
  }, [status, height]);

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (minHeight === undefined) return;
    const shapeBottom = e.currentTarget.getBoundingClientRect().top + height;
    if (e.clientY < shapeBottom) setMinHeight(undefined);
  };
  return { minHeight, onPointerMove };
}

/** pb-3 of the hit zone. */
const HIT_PAD_BOTTOM = 12;

function shapeFor(status: NotchStatus, live: string | null, size: { w: number; h: number }, systemWidth = geometry.gaming.w): NotchGeometry {
  if (status === "open") return openGeometry(size.w, size.h);
  const base = live === "system" ? { ...geometry.gaming, w: systemWidth } : live ? geometry.live : geometry.closed;
  if (status === "peek") {
    // Hover nudge relative to the current width so it also fits the live state.
    const bump = geometry.peek.w - geometry.closed.w;
    return { ...geometry.peek, w: base.w + bump };
  }
  return base;
}

/** Picks the spring for the transition (open ≠ close ≠ morph). */
function useTransitionFor(status: NotchStatus, shape: NotchGeometry, smooth = false, relax = false): Transition {
  const prev = useRef(status);
  const key = `${shape.w}x${shape.h}`;
  const prevKey = useRef(key);
  const prevW = useRef(shape.w);

  let t: Transition;
  if (status === "open") t = prev.current === "open" ? springs.morph : springs.open;
  else if (status === "peek") t = springs.peek;
  else t = prev.current === "open"
    ? springs.close
    : smooth
      ? springs.lyricWidth
      : relax && shape.w < prevW.current
        ? springs.relax
        : springs.morph;

  // Only switch when the shape actually changes, otherwise the running spring continues.
  const stable = useRef(t);
  if (prevKey.current !== key) stable.current = t;

  useEffect(() => {
    prev.current = status;
    prevKey.current = key;
    prevW.current = shape.w;
  });

  return stable.current;
}

/**
 * Quick drop: drag files over the notch and it opens on Shelf or Converter
 * (whichever was used last). A cancelled drag closes it again if it only opened for that.
 */
/** Tabs that take a drop themselves; the notch must not jump away from them. */
const ACCEPTS_DROP = new Set(["shelf", "convert", "clipboard", "notes", "ask"]);

/**
 * Put something on the notch: any open tab stays put if it accepts drops,
 * otherwise the notch opens on the last file tool.
 */
function useQuickDrop(status: NotchStatus, open: () => void, dismiss: () => void) {  const openedByDrag = useRef(false);
  const fileTool = useRef<"shelf" | "convert">("convert");
  const holding = useRef(false);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(
    () =>
      nav.subscribe(() => {
        const id = nav.get().tabId;
        if (id === "shelf" || id === "convert") fileTool.current = id;
      }),
    [],
  );

  useEffect(
    () =>
      drop.subscribe(() => {
        const { dragging, dropped } = drop.get();
        if (dragging && !holding.current) {
          holding.current = true;
          holdOpen(true);
          if (statusRef.current !== "open") {
            openedByDrag.current = true;
            open();
          }
          const current = nav.get().tabId;
          // Only jump when the notch was sitting on something unrelated. If the
          // user is already on a tool that takes drops (Clipboard, Shelf,
          // Converter, Note, Ask) the drop lands there instead of being hijacked.
          if (!ACCEPTS_DROP.has(current)) {
            navigate(fileTool.current);
          }
        } else if (!dragging && holding.current) {
          // Drag over: dropped → stay open, cancelled → close again.
          holding.current = false;
          holdOpen(false);
          if (!dropped && openedByDrag.current) dismiss();
          openedByDrag.current = false;
        }
      }),
    [open, dismiss],
  );
}

/**
 * Link to the native shell: reports the hit zone to Rust (click-through), receives
 * hover from the Rust poll and keeps the window clickable while typing.
 */
function useNativeBridge(
  hitRef: RefObject<HTMLDivElement | null>,
  onEnter: () => void,
  onLeave: () => void,
  collapse = false,
  revision = 0,
) {
  // Hooked up by the effect below; lets the drag offset re-report the moved
  // hit zone without rebuilding the observers on every pointer frame.
  const scheduleRef = useRef<() => void>(() => {});

  useEffect(() => {
    const el = hitRef.current;
    if (!isNative || !el) return;

    // The shape's size is animated by a spring → ResizeObserver fires every frame.
    // Notifications are separate fixed cards; their union keeps them clickable.
    let frame = 0;
    let cardFrame = 0;
    let cardTimer = 0;
    let cardTimerLate = 0;
    const cards = new Set<HTMLElement>();
    const report = () => {
      const r = el.getBoundingClientRect();
      let left = r.left;
      let top = r.top;
      let right = r.right;
      let bottom = r.bottom;
      if (collapse) {
        // Notification replaces the pill: only the card stays clickable, so the
        // hidden notch does not swallow desktop clicks around it.
        left = Infinity;
        top = Infinity;
        right = -Infinity;
        bottom = -Infinity;
      }
      cards.forEach((card) => {
        const c = card.getBoundingClientRect();
        if (c.width <= 0 || c.height <= 0) return;
        left = Math.min(left, c.left);
        top = Math.min(top, c.top);
        right = Math.max(right, c.right);
        bottom = Math.max(bottom, c.bottom);
      });
      if (!Number.isFinite(left) || !Number.isFinite(top)) {
        left = r.left;
        top = r.top;
        right = r.right;
        bottom = r.bottom;
      }
      setHitRect({
        x: left,
        y: top,
        w: right - left,
        h: bottom - top,
        vw: document.documentElement.clientWidth || window.innerWidth,
        vh: document.documentElement.clientHeight || window.innerHeight,
      });
    };
    // Several observers can fire in one frame; send one hit rect per frame.
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        report();
      });
    };
    scheduleRef.current = schedule;
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    const refreshCards = () => {
      const next = new Set(
        document.querySelectorAll<HTMLElement>(
          collapse ? "[data-notification-hit]" : "[data-notification-hit], [data-flyout-hit]",
        ),
      );
      for (const card of cards) if (!next.has(card)) ro.unobserve(card);
      for (const card of next) if (!cards.has(card)) ro.observe(card);
      cards.clear();
      next.forEach((card) => cards.add(card));
      schedule();
    };
    // The store changes before React commits. Check immediately, after the
    // commit frame, and once the exit spring has removed a dismissed card.
    // This replaces the old body-wide MutationObserver, which ran on every
    // unrelated DOM update (lyrics, clock, visualizations).
    const refreshSoon = () => {
      refreshCards();
      window.cancelAnimationFrame(cardFrame);
      cardFrame = window.requestAnimationFrame(refreshCards);
      window.clearTimeout(cardTimer);
      window.clearTimeout(cardTimerLate);
      cardTimer = window.setTimeout(refreshCards, 40);
      cardTimerLate = window.setTimeout(refreshCards, 450);
    };
    const unsubscribe = notifications.subscribe(refreshSoon);
    const unsubscribeFlyout = flyout.subscribe(refreshSoon);
    const unsubscribeTimer = timer.subscribe(refreshSoon);
    // Overlays such as the timer satellite can appear because music/call
    // priority changed, without any of the stores above changing. Watch only
    // child-list additions/removals and refresh when a hit overlay is involved;
    // this is much narrower than the old body-wide layout observer.
    const overlayObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of [...mutation.addedNodes, ...mutation.removedNodes]) {
          if (!(node instanceof Element)) continue;
          if (node.matches("[data-flyout-hit], [data-notification-hit]") || node.querySelector("[data-flyout-hit], [data-notification-hit]")) {
            refreshSoon();
            return;
          }
        }
      }
    });
    overlayObserver.observe(document.body, { childList: true, subtree: true });
    refreshCards();
    report();
    // A display/DPI change can alter the CSS viewport without resizing the hit
    // zone, so report that too.
    window.addEventListener("resize", schedule);

    const offHover = onNativeHover((inside) => (inside ? onEnter() : onLeave()));
    // Text field focused → hold (clickable, no collapse) until focus leaves.
    let typing = false;
    const onFocusIn = (e: FocusEvent) => {
      if (isTextField(e.target) && !typing) holdOpen((typing = true));
    };
    const onFocusOut = (e: FocusEvent) => {
      if (typing && !isTextField(e.relatedTarget)) holdOpen((typing = false));
    };
    el.addEventListener("focusin", onFocusIn);
    el.addEventListener("focusout", onFocusOut);

    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(cardFrame);
      window.clearTimeout(cardTimer);
      window.clearTimeout(cardTimerLate);
      unsubscribe();
      unsubscribeFlyout();
      unsubscribeTimer();
      overlayObserver.disconnect();
      ro.disconnect();
      window.removeEventListener("resize", schedule);
      offHover();
      el.removeEventListener("focusin", onFocusIn);
      el.removeEventListener("focusout", onFocusOut);
      if (typing) holdOpen(false);
      scheduleRef.current = () => {};
    };
  }, [hitRef, onEnter, onLeave, collapse]);

  // The shape can move (drag, saved offset) without changing size. Re-report
  // its screen rect after each move so click-through follows it.
  useEffect(() => {
    scheduleRef.current();
  }, [revision]);
}

function isInteractive(el: EventTarget | null): boolean {
  return el instanceof Element && !!el.closest("button, input, textarea, a, [role=slider]");
}

function isTextField(el: EventTarget | null): boolean {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
}

/**
 * L4 entrance (fade + slide + blur, no scale) mounted the moment the notch
 * opens, so the growing shape is never a blank black card. On close it stays
 * mounted and is clipped down by the shrinking body; only in the last stretch
 * does it crossfade to the pill, where the clock or live activity is already
 * waiting. That removes the empty shell without delaying the entrance.
 */
function OpenPanel({
  width,
  height,
  closedH,
  status,
  children,
}: {
  width: number;
  height: number;
  closedH: number;
  status: NotchStatus;
  children: ReactNode;
}) {
  const h = useContext(ShapeHeight);
  const [visible, setVisible] = useState(status === "open");
  const span = Math.max(1, height - closedH);
  // Mount before paint on open, and keep the panel through the close until the
  // body is within ~20% of the closed pill.
  useLayoutEffect(() => {
    if (status === "open") {
      setVisible(true);
    } else if ((h.get() - closedH) / span < 0.2) {
      setVisible(false);
    }
  }, [status, h, closedH, span]);
  useMotionValueEvent(h, "change", (value) => {
    if (status !== "open" && (value - closedH) / span < 0.2) setVisible(false);
  });

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="absolute top-0 left-1/2 flex flex-col"
          style={{ width, height, marginLeft: -width / 2 }}
          initial={{ opacity: 0, transform: "translateY(-6px)", filter: "blur(6px)" }}
          animate={{ opacity: 1, transform: "translateY(0px)", filter: "blur(0px)", transition: content.enter }}
          exit={{ opacity: 0, transform: "translateY(-4px)", filter: "blur(4px)", transition: content.exit }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Discontinued / mandatory-update gate rendered inside OpenPanel.
 * Renders zero DOM when neither `discontinued` nor `blocked` is active.
 */
function AppDisabledOverlay() {
  const u = update.use();
  if (!u.discontinued && !u.blocked) return null;

  const quitApp = async () => {
    try {
      const { exit } = await import("@tauri-apps/plugin-process");
      await exit(0);
    } catch {
      window.close();
    }
  };

  if (u.discontinued) {
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label="WinZal Discontinued"
        className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 rounded-[inherit] bg-[#0b0b0d]/95 px-6 text-center backdrop-blur-md"
      >
        <div className="text-[15px] font-semibold tracking-[-0.01em] text-white">WinZal Discontinued</div>
        <p className="max-w-[340px] text-[12px] leading-[17px] text-white/75">
          {u.blockMessage ?? "WinZal has been discontinued and is no longer available."}
        </p>
        <div className="mt-1 flex items-center gap-2">
          <button
            type="button"
            onClick={() => void quitApp()}
            className="pressable rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-black hover:bg-white/90"
          >
            Quit WinZal
          </button>
        </div>
      </div>
    );
  }

  const isDownloading = u.phase === "downloading";
  const isChecking = u.phase === "checking";
  const isReady = u.phase === "available";
  const pct = Math.max(0, Math.min(100, Math.round(u.progress * 100)));

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Update Required"
      className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 rounded-[inherit] bg-[#0b0b0d]/95 px-6 text-center backdrop-blur-md"
    >
      <div className="text-[15px] font-semibold tracking-[-0.01em] text-white">Update Required</div>
      <p className="max-w-[340px] text-[12px] leading-[17px] text-white/75">
        {u.blockMessage ?? "This version of WinZal is no longer supported. Update to continue."}
      </p>
      {u.current && (
        <div className="rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-medium tabular text-white/60">
          Installed: v{u.current}
        </div>
      )}
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          disabled={isDownloading || isChecking}
          onClick={() => {
            if (isReady) void installUpdate();
            else void checkForUpdate(false);
          }}
          className="pressable rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-black hover:bg-white/90 disabled:opacity-60"
        >
          {isDownloading
            ? pct > 0
              ? `Downloading ${pct}%`
              : "Downloading..."
            : isChecking
              ? "Checking..."
              : isReady && u.version
                ? `Install v${u.version}`
                : "Check for Update"}
        </button>
        <button
          type="button"
          onClick={() => void systemControls.openUri(RELEASES_URL)}
          className="pressable rounded-full bg-white/10 px-3.5 py-1.5 text-[12px] font-medium text-white/85 hover:bg-white/15 hover:text-white"
        >
          GitHub Releases
        </button>
      </div>
    </div>
  );
}
