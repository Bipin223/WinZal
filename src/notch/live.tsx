import { useContext, useEffect, useRef } from "react";
import { AnimatePresence, motion, useTransform } from "motion/react";
import { springs } from "../design/motion";
import { useNowPlaying } from "../platform/media";
import { LiveActivity } from "../features/now-playing/LiveActivity";
import { LiveTimer, useTimerLive } from "../features/timer/LiveTimer";
import { LiveDiscord } from "../features/discord/LiveDiscord";
import { callView, useDiscordCall } from "../features/discord/store";
import { LiveGaming } from "../features/system/LiveGaming";
import { useGamingLive } from "../features/system/gaming";
import { settings } from "../settings/store";
import { geometry } from "./geometry";
import { LiveSpread, ShapeWidth } from "./liveEdges";

/**
 * Which live activity the closed notch shows. Exactly one, by priority:
 * gaming mode (turned on deliberately) before time-critical (timer, call) before
 * background (music). Add new activities here. The ID is also the tool that opens.
 */
export function useLiveActivity(): { id: string | null } {
  const gaming = useGamingLive();
  const timerLive = useTimerLive();
  const call = useDiscordCall();
  const np = useNowPlaying();
  const s = settings.use();
  const musicInPill = s.appearance.musicInPill;
  const view = callView.use();
  const canSwap = !!call && !!np?.isPlaying && musicInPill;
  useEffect(() => {
    if (!canSwap) callView.set(null);
  }, [canSwap]);
  const showMusicInCall = canSwap && view === "music";
  if (gaming) return { id: "system" };
  if (call && !showMusicInCall) return { id: "discord" };
  if (np?.isPlaying && musicInPill) return { id: "media" };
  if (timerLive) return { id: "timer" };
  if (call) return { id: "discord" };
  return { id: null };
}

/**
 * The activity sits in a fixed box the size of the closed live notch, centered. Its two
 * sides (LiveEdge) follow the shape's edges by transform as it opens, closes or peeks.
 * Pinned to the edges by layout instead, they crept in pixel steps (issue #3).
 */
export function LiveSlot({ id, open = false, recordingExtra = 0, extra = 0, callExtra = 0, widthExtra = 0, height, systemWidth, restWidth }: { id: string | null; open?: boolean; recordingExtra?: number; extra?: number; callExtra?: number; widthExtra?: number; height?: number; systemWidth?: number; restWidth?: number }) {
  const np = useNowPlaying();
  const call = useDiscordCall();
  // Keep the last size while an activity fades out (id is null when the notch opens).
  const last = useRef(id);
  if (id) last.current = id;
  const box = last.current === "system" ? { ...geometry.gaming, w: systemWidth ?? geometry.gaming.w } : geometry.live;
  // The recording chip and a long lyric line both live at the edges; give the
  // live content the same extra width as the shape so text can use it.
  const width = box.w + widthExtra + (last.current === "media" ? extra : 0) + (last.current === "discord" ? callExtra : 0);
  // While an activity fades out, shrink its row with the notch instead of
  // leaving the old live width behind the contracting shape.
  const targetWidth = id ? width : (restWidth ?? geometry.closed.w);
  const boxW = useRef(targetWidth);
  boxW.current = targetWidth;
  // While the badge is reserved on the right, the live row keeps its original
  // width and position; the extra space belongs to the badge, not the row.
  const reserve = useRef(recordingExtra);
  reserve.current = recordingExtra;
  const spread = useTransform(useContext(ShapeWidth), (w) =>
    reserve.current > 0 ? 0 : Math.max(0, (w - boxW.current) / 2),
  );
  // The content follows the same curve as the shape. Without this the live row
  // snapped to the new width while only the notch outline eased, which made
  // extension look like a jump. `morph` covers open/close and non-lyric sizes.
  const widthTransition =
    !id && targetWidth < width
      ? springs.relax
      : (last.current === "media" && extra > 0) || (last.current === "discord" && callExtra > 0)
        ? springs.lyricWidth
        : springs.morph;
  return (
    <LiveSpread.Provider value={spread}>
      <motion.div
        className="absolute top-0 left-1/2"
        initial={false}
        animate={{ width: targetWidth, marginLeft: -targetWidth / 2, x: -recordingExtra / 2 }}
        transition={widthTransition}
        style={{ height: height ?? box.h, display: open ? "none" : undefined }}
      >
        <AnimatePresence initial={false}>
          {id === "system" && <LiveGaming key="system" />}
          {id === "timer" && <LiveTimer key="timer" />}
          {id === "discord" && call && (
            <LiveDiscord key="discord" call={call} />
          )}
          {id === "media" && np && <LiveActivity key="media" np={np} />}
        </AnimatePresence>
      </motion.div>
    </LiveSpread.Provider>
  );
}
