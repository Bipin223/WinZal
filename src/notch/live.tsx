import { useEffect, useMemo } from "react";
import { AnimatePresence, motionValue } from "motion/react";
import { useNowPlaying } from "../platform/media";
import { LiveActivity } from "../features/now-playing/LiveActivity";
import { LiveTimer, useTimerLive } from "../features/timer/LiveTimer";
import { LiveDiscord } from "../features/discord/LiveDiscord";
import { callView, useDiscordCall } from "../features/discord/store";
import { LiveGaming } from "../features/system/LiveGaming";
import { useGamingLive } from "../features/system/gaming";
import { settings } from "../settings/store";
import { geometry } from "./geometry";
import { LiveSpread } from "./liveEdges";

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
 * The live activity spans NotchShape's exact animated width (inset-x-0) so the
 * shape's single spring is the sole source of truth. Eliminates the two-spring
 * drift and LiveSpread jump that occurred when lyric lines expanded/contracted.
 */
export function LiveSlot({
  id,
  height,
}: {
  id: string | null;
  recording?: boolean;
  extra?: number;
  callExtra?: number;
  widthExtra?: number;
  height?: number;
  systemWidth?: number;
  restWidth?: number;
}) {
  const np = useNowPlaying();
  const call = useDiscordCall();
  const zeroSpread = useMemo(() => motionValue(0), []);
  const boxHeight = id === "system" ? geometry.gaming.h : (height ?? geometry.live.h);

  return (
    <LiveSpread.Provider value={zeroSpread}>
      <div className="absolute inset-x-0 top-0" style={{ height: boxHeight }}>
        <AnimatePresence initial={false}>
          {id === "system" && <LiveGaming key="system" />}
          {id === "timer" && <LiveTimer key="timer" />}
          {id === "discord" && call && (
            <LiveDiscord key="discord" call={call} />
          )}
          {id === "media" && np && <LiveActivity key="media" np={np} />}
        </AnimatePresence>
      </div>
    </LiveSpread.Provider>
  );
}
