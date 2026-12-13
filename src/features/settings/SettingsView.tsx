import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, Reorder } from "motion/react";
import {
  ArrowsInLineHorizontal,
  DotsSixVertical,
  GameController,
  Keyboard,
  Lightning,
  Lightbulb,
  Monitor,
  MusicNotesSimple,
  Palette,
  ShieldCheck,
  SlidersHorizontal,
  SquaresFour,
  Stop,
  Timer,
  UserCircle,
  X,
  type Icon,
} from "@phosphor-icons/react";
import { content, fade, springs } from "../../design/motion";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { isNative } from "../../platform/native";
import { alarmSounds, playAlarm, stopAlarm, type AlarmDuration } from "../../lib/sound";
import { nav } from "../../notch/nav";
import { requestSize } from "../../notch/size";
import { tabs } from "../../notch/tabs";
import { holdOpen } from "../../notch/useNotchState";
import { autostart, display, fetchFps, fpsHelperReady, requestToastAccess, secrets, systemControls, toastAccess, unlockFps, type ChangelogEntry, type MonitorInfo, type SecretName, type ToastAccess } from "../../platform/services";
import { settings, updateAsk, updateSettings, type AskProvider, type Settings, type TypeRole, DEFAULT_TYPOGRAPHY } from "../../settings/store";
import { TYPE_ROLES, typeValues } from "../appearance/typography";
import { ChatBubbleIcon } from "../../ui/ChatBubbleIcon";
import { MediaPlayIcon, RefreshIcon } from "../../ui/glyphs";
import { DiscordLogo } from "../../ui/brands";
import { Button, Group, Row, Segmented, Select, Slider, Switch, TextField } from "../../ui/controls";
import { SelectedDot } from "../../ui/SelectedDot";
import { effortLevels, listModels, providerInfo } from "../ask/providers";
import { discordState, reconnectDiscord } from "../discord/store";
import { fps } from "../system/gaming";
import { FpsStat, GamingBars, GamingStat } from "../system/LiveGaming";
import { PlaceSearch } from "../weather/WeatherView";
import { ProfileAvatar } from "../profile/Avatar";
import { useAccount } from "../profile/store";
import { AppearanceView } from "../appearance/AppearanceView";
import { MusicSettings } from "./MusicSettings";
import { AboutView } from "./AboutView";
import { TipsView } from "./TipsView";
import { VaultSettings } from "../vault/VaultSettings";
import { detectPlace } from "../weather/store";
import { focusMode, refreshFocusMode, setFocusMode } from "../../notch/focus";
import { silentMode, setSilentMode } from "../../notch/silent";
import { checkForUpdate, installUpdate, update } from "../../lib/update";
import { between, changelog, itemText, markSeen, useUnseen } from "../../lib/changelog";
import { privacy, togglePresentation, usePresenting } from "../privacy/store";
import { previewDiscord, previewIsland, previewTimer } from "../../notifications/store";
import { locale, t, tBackend } from "../../i18n";

type PageId = "general" | "notch" | "appearance" | "performance" | "music" | "gaming" | "privacy" | "tools" | "timer" | "ai" | "discord" | "tips" | "about";

const pages: { id: PageId; label: string; icon: Icon }[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "notch", label: "Notch", icon: Monitor },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "performance", label: "Performance", icon: Lightning },
  { id: "music", label: "Music", icon: MusicNotesSimple },
  { id: "gaming", label: "Gaming", icon: GameController },
  { id: "privacy", label: "Privacy", icon: ShieldCheck },
  { id: "tools", label: "Tools", icon: SquaresFour },
  { id: "timer", label: "Timer", icon: Timer },
  { id: "ai", label: "AI", icon: ChatBubbleIcon as unknown as Icon },
  { id: "discord", label: "Discord", icon: DiscordLogo },
  { id: "tips", label: "Tips", icon: Lightbulb },
  { id: "about", label: "About", icon: UserCircle },
];

/** Deep links from other tools (`navigate("settings", "<section>")`) Ã¢â€ â€™ page holding that section. */
const sectionPage: Record<string, PageId> = {
  weather: "general",
  updates: "about",
  display: "notch",
  behavior: "notch",
  appearance: "appearance",
  notch: "notch",
  performance: "performance",
  gpu: "performance",
  fps: "performance",
  music: "music",
  lyrics: "music",
  gaming: "gaming",
  presentation: "privacy",
  privacy: "privacy",
  alarm: "timer",
  ask: "ai",
  discord: "discord",
  vault: "tools",
  about: "about",
};

/** Last open page survives closing/opening the notch (the component is rebuilt). */
let savedPage: PageId = "general";

/** One fixed shape for every settings page so switching sections never resizes the notch. */
const SETTINGS_SIZE = { w: 660, h: 460 };

/**
 * Settings like macOS: categories on the left, only their content on the right.
 * Other tools jump straight to their section via `navigate("settings", "<section>")`.
 */
export function SettingsView() {
  const { section } = nav.use();
  const [page, setPageState] = useState<PageId>(() => (section && sectionPage[section]) || savedPage);
  const scroller = useRef<HTMLDivElement>(null);
  const setPage = (p: PageId) => {
    savedPage = p;
    setPageState(p);
  };

  useEffect(() => {
    requestSize("settings", SETTINGS_SIZE);
    return () => requestSize("settings", null);
  }, []);

  useEffect(() => {
    if (!section || !sectionPage[section]) return;
    setPage(sectionPage[section]);
    // The section only exists after the page switch.
    const id = window.setTimeout(
      () => scroller.current?.querySelector<HTMLElement>(`#settings-${section}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
      120,
    );
    return () => window.clearTimeout(id);
  }, [section]);

  return (
    <div className="flex h-full gap-3 px-4 pt-1 pb-3">
      <nav className="flex w-[136px] shrink-0 flex-col gap-0.5 overflow-y-auto pr-0.5 [scrollbar-width:none]">
        {pages.map((p) => {
          const active = p.id === page;
          return (
            <button
              key={p.id}
              onClick={() => setPage(p.id)}
              aria-current={active ? "page" : undefined}
              className={`pressable relative flex h-8 items-center gap-2 rounded-[8px] px-2.5 text-left text-body transition-colors duration-150 ${
                active ? "text-label" : "text-label-3 hover:text-label-2"
              }`}
            >
              {active && <motion.span layoutId="settings-page" className="absolute inset-0 rounded-[8px] bg-fill-2" transition={springs.snappy} />}
              <p.icon size={15} weight={active ? "fill" : "bold"} className="relative shrink-0" />
              <span className="relative truncate">{t(p.label)}</span>
            </button>
          );
        })}
      </nav>
      {/* Ref on the stable container: popLayout doesn't pass refs to the child. */}
      <div ref={scroller} className="relative min-w-0 flex-1">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={page}
            className="absolute inset-0 flex flex-col gap-4 overflow-y-auto pb-6 [scrollbar-width:none]"
            style={{ maskImage: "linear-gradient(180deg, #000 calc(100% - 28px), transparent)" }}
            initial={{ opacity: 0, transform: "translateY(3px)" }}
            animate={{ opacity: 1, transform: "translateY(0px)", transition: content.enter }}
            exit={{ opacity: 0, transform: "translateY(-3px)", transition: content.exit }}
          >
            {page === "general" && (
              <>
                <General />
                <NotificationsDemo />
                <Weather />
              </>
            )}
            {page === "notch" && (
              <>
                <NotchWindow />
                <NotchBehavior />
                <AppearanceView mode="notch" />
              </>
            )}
            {page === "appearance" && <AppearanceView mode="appearance" extra={<Typography />} />}
            {page === "performance" && <Performance />}
            {page === "music" && <MusicSettings />}
            {page === "gaming" && <GamingSettings />}
            {page === "privacy" && (
              <>
                <Presentation />
                <Privacy />
              </>
            )}
            {page === "tools" && (
              <>
                <Tools />
                <VaultSettings />
              </>
            )}
            {page === "timer" && <Alarm />}
            {page === "ai" && (
              <>
                <Ask />
              </>
            )}
            {page === "discord" && <Discord />}
            {page === "tips" && <TipsView />}
            {page === "about" && (
              <>
                <AboutView />
                <Updates />
              </>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

/** Version, update check and (optionally) automatic install. */
function Updates() {
  const updates = settings.use().updates;
  const auto = updates.auto;
  const install = updates.install;
  const u = update.use();
  const unseen = useUnseen();
  // Remember what was new when the section opened, so the labels stay while reading.
  const [fresh] = useState(() => new Set(unseen.map((e) => e.version)));
  const [showLog, setShowLog] = useState(false);
  const busy = u.phase === "checking" || u.phase === "downloading";
  const status = {
    idle: undefined,
    checking: t("Checking …"),
    current: t("You have the latest version"),
    available: t("New version found"),
    downloading: t("Downloading … {n} %", { n: Math.round(u.progress * 100) }),
    error: t("Check failed – try again later"),
  }[u.phase];
  const upcoming = u.notes && u.version && u.current ? between(u.notes, u.current, u.version) : [];

  return (
    <Group title={t("Updates")} id="settings-updates">
      <Row label={t("Version {v}", { v: u.current ?? "—" })} status={status}>
        <Button disabled={busy} onClick={() => void checkForUpdate()}>
          {t("Check now")}
        </Button>
      </Row>
      <AnimatePresence initial={false}>
        {(u.phase === "available" || u.phase === "downloading") && u.version && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={fade} className="overflow-hidden">
            <Row label={t("Version {v} available", { v: u.version })}>
              {u.phase === "downloading" ? (
                <div className="h-1.5 w-28 overflow-hidden rounded-full bg-fill-2">
                  <div className="h-full origin-left rounded-full bg-label transition-transform duration-150 ease-linear" style={{ transform: `scaleX(${u.progress})` }} />
                </div>
              ) : (
                <Button primary onClick={() => void installUpdate()}>
                  {t("Update now")}
                </Button>
              )}
            </Row>
            {upcoming.length > 0 && <ChangelogList entries={upcoming} />}
          </motion.div>
        )}
      </AnimatePresence>
      <Row
        label={
          <span className="flex items-center gap-1.5">
            {t("What's new")}
            {unseen.length > 0 && !showLog && <span className="size-[7px] rounded-full bg-link" />}
          </span>
        }
        status={unseen.length > 0 ? t(unseen.length === 1 ? "New in version {v}" : "{n} versions since your last update", { v: unseen[0].version, n: unseen.length }) : undefined}
      >
        <Button
          onClick={() => {
            if (!showLog) markSeen();
            setShowLog((v) => !v);
          }}
        >
          {showLog ? t("Hide") : t("Show")}
        </Button>
      </Row>
      <AnimatePresence initial={false}>
        {showLog && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={fade} className="overflow-hidden">
            <ChangelogList entries={between(changelog, null, u.current ?? changelog[0].version)} fresh={fresh} />
          </motion.div>
        )}
      </AnimatePresence>
      <Row label={t("Check automatically")}>
        <Switch label={t("Check automatically")} checked={auto} onChange={(on) => updateSettings({ updates: { ...updates, auto: on } })} />
      </Row>
      <Row label={t("Install automatically")}>
        <Switch label={t("Install automatically")} checked={install} onChange={(on) => updateSettings({ updates: { ...updates, install: on } })} />
      </Row>
    </Group>
  );
}

/** Versions with their short notes; `fresh` marks the ones new since your last update. */
function ChangelogList({ entries, fresh }: { entries: ChangelogEntry[]; fresh?: Set<string> }) {
  const date = new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", year: "numeric" });
  return (
    <div className="flex flex-col gap-3 px-3 pt-1.5 pb-3">
      {entries.map((e, i) => (
        <motion.div
          key={e.version}
          initial={{ opacity: 0, transform: "translateY(4px)" }}
          animate={{ opacity: 1, transform: "translateY(0px)" }}
          transition={{ ...content.enter, delay: 0.04 * Math.min(i, 6) }}
        >
          <div className="flex items-baseline gap-1.5 text-caption">
            <span className="tabular font-semibold text-label">{e.version}</span>
            {fresh?.has(e.version) && <span className="font-medium text-link">{t("New")}</span>}
            <span className="ml-auto text-label-3">{date.format(new Date(`${e.date}T12:00:00`))}</span>
          </div>
          <ul className="mt-1 flex flex-col gap-0.5">
            {e.items.map((item, j) => (
              <li key={j} className={`flex gap-2 text-footnote ${item.highlight ? "font-semibold text-label" : "text-label-2"}`}>
                <span aria-hidden className={`mt-[7px] size-[3px] shrink-0 rounded-full ${item.highlight ? "bg-label" : "bg-label-3"}`} />
                <span>{itemText(item)}</span>
              </li>
            ))}
          </ul>
        </motion.div>
      ))}
    </div>
  );
}

function Ask() {
  const s = settings.use();
  const provider = s.ask.provider;
  const cfg = s.ask.configs[provider];
  const base = provider === "custom" ? cfg.baseUrl : "";
  const [models, setModels] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (provider === "custom" && !base.trim()) {
      setModels([]);
      setError(t("Set the base URL first"));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await listModels(provider, base);
      setModels(list);
      // A sensible first choice when no model is selected yet.
      if (!cfg.model.trim() && list.length) {
        const preferred =
          provider === "gemini"
            ? ["gemini-3.5-flash", "gemini-4-argon", "gemini-3.8-flash"].find((m) => list.includes(m))
            : provider === "groq"
              ? ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"].find((m) => list.includes(m))
              : undefined;
        updateAsk(provider, { model: preferred ?? list[0] });
      }
    } catch (e) {
      const message = String(e);
      setError(message === "no-key" ? t("Save an API key first") : tBackend(message));
      setModels([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setModels([]);
    setError(null);
    void load();
    // Refetch only when the provider or its base URL changes, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, base]);

  const options = (models.includes(cfg.model) || !cfg.model ? models : [cfg.model, ...models]).map((m) => ({
    value: m,
    label: m,
  }));


  return (
    <Group title={t("AI Chat")} id="settings-ask">
      <Row label={t("Provider")}>
        <Segmented<AskProvider>
          id="ask-provider"
          size="sm"
          value={provider}
          onChange={(next) => updateSettings({ ask: { ...s.ask, provider: next } })}
          options={(Object.keys(providerInfo) as AskProvider[]).map((p) => ({ value: p, label: providerInfo[p].label }))}
        />
      </Row>
      {provider === "custom" && (
        <Row label={t("Base URL")}>
          <TextField
            value={s.ask.configs.custom.baseUrl}
            onChange={(baseUrl) => updateAsk("custom", { baseUrl: baseUrl.trim() })}
            placeholder="https://your-api/v1"
            width="w-52"
          />
        </Row>
      )}
      <SecretRow
        name={`ai.${provider}` as SecretName}
        label={t("API key")}
        onSaved={() => void load()}
      />
      <Row label={t("Model")} error={error ?? undefined}>
        <div className="flex items-center gap-1.5">
          {models.length ? (
            <Select
              value={cfg.model || models[0]}
              options={options}
              onChange={(model) => updateAsk(provider, { model })}
              width="w-52"
            />
          ) : (
            <TextField
              value={cfg.model}
              onChange={(model) => updateAsk(provider, { model: model.trim() })}
              placeholder={t(providerInfo[provider].modelHint)}
              width="w-52"
            />
          )}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            title={t("Loading models…")}
            aria-label={t("Loading models…")}
            className="pressable flex size-7 shrink-0 items-center justify-center rounded-full text-label-3 hover:text-label disabled:opacity-40"
          >
            <RefreshIcon size={14} className={loading ? "animate-spin" : ""} />
          </button>
        </div>
      </Row>
      <Row label="Effort">
        <Segmented
          id="ask-effort-settings"
          size="sm"
          value={cfg.effort}
          onChange={(effort) => updateAsk(provider, { effort })}
          options={effortLevels}
        />
      </Row>
      <Row label={t("Save chats")}>
        <Switch
          label={t("Save chats")}
          checked={s.ask.saveHistory}
          onChange={(on) => updateSettings({ ask: { ...s.ask, saveHistory: on } })}
        />
      </Row>
    </Group>
  );
}

/** Center-crops a picked image to a 320 px JPEG data URL; small enough for settings. */
async function squarePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("image"));
      img.src = url;
    });
    const side = 320;
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    const edge = Math.min(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(
      img,
      (img.naturalWidth - edge) / 2,
      (img.naturalHeight - edge) / 2,
      edge,
      edge,
      0,
      0,
      side,
      side,
    );
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function ProfileSettings() {
  const s = settings.use();
  const account = useAccount();
  const pickerRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pickingRef = useRef(false);
  const p = s.profile;
  const name = p?.name ?? "";
  const customPhoto = p?.photo ?? "";
  const shownName = name.trim() || account.name || t("You");

  // The native file dialog takes focus. Hold the notch open until the picker
  // returns, otherwise Settings unmounts before the change event is delivered.
  const releasePicker = () => {
    if (!pickingRef.current) return;
    pickingRef.current = false;
    setPicking(false);
    holdOpen(false);
    const input = pickerRef.current;
    pickerRef.current = null;
    input?.remove();
  };

  const choose = () => {
    if (busy || pickingRef.current) return;
    pickingRef.current = true;
    setPicking(true);
    holdOpen(true);
    // Create the file input only while needed. Keeping a native file input
    // mounted in every Settings visit retains WebView file-chooser state.
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp,image/bmp";
    input.style.position = "fixed";
    input.style.left = "-9999px";
    input.style.width = "1px";
    input.style.height = "1px";
    input.style.opacity = "0";
    input.onchange = () => {
      const picked = input.files?.[0];
      input.value = "";
      if (picked) void pick(picked).finally(releasePicker);
      else releasePicker();
    };
    input.addEventListener("cancel", releasePicker);
    pickerRef.current = input;
    document.body.appendChild(input);
    input.click();
  };

  useEffect(() => {
    if (!picking) return;
    let focusTimer: number | undefined;
    const onFocus = () => {
      // Focus returns before the change event on some WebView2 builds.
      window.clearTimeout(focusTimer);
      focusTimer = window.setTimeout(releasePicker, 1500);
    };
    window.addEventListener("focus", onFocus);
    const safety = window.setTimeout(releasePicker, 60_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearTimeout(focusTimer);
      window.clearTimeout(safety);
    };
    // releasePicker only reads refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking]);

  useEffect(
    () => () => {
      if (pickingRef.current) {
        pickingRef.current = false;
        holdOpen(false);
        pickerRef.current?.remove();
        pickerRef.current = null;
      }
    },
    [],
  );

  async function pick(picked: File) {
    if (/\.(heic|heif)$/i.test(picked.name)) {
      setError(t("HEIC isn't supported here. Choose JPG or PNG."));
      return;
    }
    if (!picked.type.startsWith("image/")) {
      setError(t("Choose an image file."));
      return;
    }
    if (picked.size > 12 * 1024 * 1024) {
      setError(t("Choose an image under 12 MB."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const photo = await squarePhoto(picked);
      updateSettings((cur) => ({ profile: { ...cur.profile, photo } }));
    } catch {
      setError(t("Could not read that image. Choose JPG or PNG."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Group title={t("Profile")} id="settings-profile">
      <Row
        label={t("Photo")}
        status={
          customPhoto
            ? t("Custom photo")
            : account.photo
              ? t("Windows account photo")
              : t("No photo yet")
        }
        error={error}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={choose}
            disabled={busy || picking}
            className="pressable rounded-full disabled:opacity-45"
            aria-label={t("Choose photo")}
            title={t("Choose photo")}
          >
            <ProfileAvatar photo={customPhoto || account.photo} name={shownName} size={30} />
          </button>
          <Button onClick={choose} disabled={busy || picking}>
            {picking ? t("Choosing …") : busy ? t("Reading …") : t("Choose photo")}
          </Button>
          {customPhoto && (
            <Button onClick={() => updateSettings((cur) => ({ profile: { ...cur.profile, photo: "" } }))}>
              {t("Remove")}
            </Button>
          )}
        </div>
      </Row>
      <Row
        label={t("Name")}
        status={!name.trim() && account.name ? t("Windows name: {name}", { name: account.name }) : undefined}
      >
        <TextField
          value={name}
          onChange={(value) => updateSettings((cur) => ({ profile: { ...cur.profile, name: value } }))}
          placeholder={account.name || t("Your name")}
          width="w-44"
        />
      </Row>
      <Row label={t("Show in Overview")}>
        <Switch
          label={t("Show in Overview")}
          checked={p?.show !== false}
          onChange={(show) => updateSettings((cur) => ({ profile: { ...cur.profile, show } }))}
        />
      </Row>
      <Row label={t("Show photo")}>
        <Switch
          label={t("Show photo")}
          checked={p?.showPhoto !== false}
          onChange={(showPhoto) => updateSettings((cur) => ({ profile: { ...cur.profile, showPhoto } }))}
        />
      </Row>
      <Row label={t("Show name")}>
        <Switch
          label={t("Show name")}
          checked={p?.showName !== false}
          onChange={(showName) => updateSettings((cur) => ({ profile: { ...cur.profile, showName } }))}
        />
      </Row>
    </Group>
  );
}

function General() {
  const s = settings.use();
  const [auto, setAuto] = useState<boolean | null>(null);
  useEffect(() => {
    void autostart.get().then(setAuto);
  }, []);

  return (
    <>
      <ProfileSettings />
      <Group title={t("Opening")}>
        <Row label={t("Open")}>
          <Segmented
            id="open-mode"
          size="sm"
          value={s.openMode}
          onChange={(openMode) => updateSettings({ openMode })}
          options={[
            { value: "hover", label: t("Hover") },
            { value: "click", label: t("Click") },
          ]}
        />
      </Row>
      <AnimatePresence initial={false}>
        {s.openMode === "hover" && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={fade} className="overflow-hidden">
            <Row label={t("Hover delay")}>
              <Segmented
                id="hover-delay"
                size="sm"
                value={s.hoverDelay}
                onChange={(hoverDelay) => updateSettings({ hoverDelay })}
                options={[
                  { value: "fast", label: t("Fast") },
                  { value: "normal", label: t("Normal") },
                  { value: "patient", label: t("Patient") },
                ]}
              />
            </Row>
          </motion.div>
        )}
      </AnimatePresence>
      </Group>
      <Group title={t("Startup")}>
        <Row label={t("Start with Windows")}>
          {auto !== null && (
          <Switch
            label={t("Start with Windows")}
            checked={auto}
            onChange={(v) => {
              setAuto(v);
              void autostart.set(v);
            }}
          />
        )}
      </Row>
      <Row label={t("Shortcut")}>
        <span className="flex items-center gap-1 text-caption text-label-2">
          <Keyboard size={13} weight="bold" className="text-label-3" />
          {["Ctrl", "Alt", "Space"].map((k) => (
            <kbd key={k} className="rounded-[5px] bg-fill-2 px-1.5 py-0.5 font-sans text-caption">{t(k)}</kbd>
          ))}
        </span>
      </Row>

      </Group>
    </>
  );
}

/** Where the notch shows up. */
function NotchWindow() {
  const s = settings.use();
  const d = s.display;
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  useEffect(() => {
    void display.monitors().then(setMonitors);
  }, []);
  // Show the FPS row in Settings even when gaming mode has not drawn a value yet.
  // A direct ETW attempt fails asynchronously, so poll briefly until the state is known.
  useEffect(() => {
    let alive = true;
    const load = () => void fetchFps().then((r) => alive && fps.set({ value: r.fps, error: r.error }));
    load();
    const id = window.setInterval(load, 1500);
    const stop = window.setTimeout(() => window.clearInterval(id), 6000);
    return () => {
      alive = false;
      window.clearInterval(id);
      window.clearTimeout(stop);
    };
  }, []);
  const label = (m: MonitorInfo, i: number) => `${m.primary ? t("Main display") : t("Display {n}", { n: i + 1 })} · ${m.width}×${m.height}`;

  return (
    <Group title={t("Window")} id="settings-display">
      <Row label={t("Visibility")}>
        <Segmented
          id="display-visibility"
          size="sm"
          value={d.visibility}
          onChange={(visibility) => updateSettings((cur) => ({ display: { ...cur.display, visibility } }))}
          options={[
            { value: "always", label: t("Always on top") },
            { value: "hide-fullscreen", label: t("Full screen: hide") },
          ]}
        />
      </Row>
      {monitors.length > 1 && (
        <Row label={t("Monitor")}>
          <Select
            width="w-52"
            value={d.monitor ?? monitors.find((m) => m.primary)?.name ?? monitors[0].name}
            onChange={(name) => updateSettings((cur) => ({ display: { ...cur.display, monitor: monitors.find((m) => m.name === name)?.primary ? null : name } }))}
            options={monitors.map((m, i) => ({ value: m.name, label: label(m, i) }))}
          />
        </Row>
      )}
      {d.offset !== 0 && (
        <Row label={t("Position")}>
          <Button onClick={() => updateSettings((cur) => ({ display: { ...cur.display, offset: 0 } }))}>
            <span className="flex items-center gap-1.5">
              <ArrowsInLineHorizontal size={13} weight="bold" /> {t("Center")}
            </span>
          </Button>
        </Row>
      )}
    </Group>
  );
}

/** Closed-notch behaviour. */
function NotchBehavior() {
  const s = settings.use();
  const silent = silentMode.use();
  return (
    <Group title={t("Behavior")} id="settings-behavior">
      <Row label={t("Silent mode")}>
        <Switch label={t("Silent mode")} checked={silent} onChange={setSilentMode} />
      </Row>
      <Row label={t("Ghost style")}>
        <Segmented
          id="ghost-style"
          size="sm"
          value={s.appearance.ghostSolid ? "solid" : "faded"}
          onChange={(ghostStyle) =>
            updateSettings((cur) => ({
              appearance: { ...cur.appearance, ghostSolid: ghostStyle === "solid" },
            }))
          }
          options={[
            { value: "faded", label: t("Faded") },
            { value: "solid", label: t("Solid") },
          ]}
        />
      </Row>
      <Row label={t("Drag animation")}>
        <Switch
          label={t("Drag animation")}
          checked={s.appearance.dragAnimation}
          onChange={(dragAnimation) => updateSettings((cur) => ({ appearance: { ...cur.appearance, dragAnimation } }))}
        />
      </Row>
    </Group>
  );
}

/** Privacy indicators and capture behaviour. */
function Privacy() {
  const s = settings.use();
  const focus = focusMode.use();
  useEffect(() => {
    void refreshFocusMode();
  }, []);
  return (
    <Group title={t("Privacy")} id="settings-privacy">
      <Row label={t("Do not disturb")}>
        <Switch label={t("Do not disturb")} checked={focus} onChange={setFocusMode} />
      </Row>
      <Row label={t("Recording dots")}>
        <Switch label={t("Recording dots")} checked={s.privacyDots} onChange={(privacyDots) => updateSettings({ privacyDots })} />
      </Row>
    </Group>
  );
}

/** Font roles: size and weight offsets, 0 = default. */
function Typography() {
  const s = settings.use();
  const typo = s.typography;
  const uiFont = s.appearance.uiFont;
  const [role, setRole] = useState<TypeRole>("body");
  const axis = typo[role];
  const info = TYPE_ROLES.find((r) => r.value === role)!;
  const eff = typeValues(role, axis);
  const setAxis = (patch: Partial<{ size: number; weight: number }>) =>
    updateSettings((cur) => ({
      typography: { ...cur.typography, [role]: { ...cur.typography[role], ...patch } },
    }));
  const formatSize = (value: number) => (value === 0 ? t("Default") : `${value > 0 ? "+" : ""}${value.toFixed(1)} px`);
  const formatWeight = (value: number) => (value === 0 ? t("Default") : `${value > 0 ? "+" : ""}${value}`);
  return (
    <Group title={t("Font")} id="settings-font">
      <Row label={t("Font family")}>
        <Select
          value={uiFont}
          onChange={(uiFont) => updateSettings((cur) => ({ appearance: { ...cur.appearance, uiFont } }))}
          options={[
            { value: "dm-sans", label: "DM Sans" },
            { value: "inter", label: "Inter" },
            { value: "onest", label: "Onest" },
            { value: "system", label: "System" },
            { value: "mono", label: "Mono" },
          ]}
          width="w-32"
        />
      </Row>
      <div className="grid grid-cols-5 gap-1.5 px-3 pt-3">
        {TYPE_ROLES.map((entry) => (
          <button
            key={entry.value}
            type="button"
            onClick={() => setRole(entry.value)}
            className={`relative overflow-hidden rounded-[10px] border p-1 transition-colors ${
              role === entry.value ? "border-label bg-fill-2" : "border-separator bg-fill-1 hover:bg-fill-2"
            }`}
          >
            <div className="flex h-9 items-center justify-center rounded-[7px] bg-fill-2">
              <span className={`${entry.className} text-label`}>Aa</span>
            </div>
            <div className="mt-1 text-center text-[9px] font-medium text-label">{t(entry.label)}</div>
            {role === entry.value && <SelectedDot className="absolute top-1.5 right-1.5" />}
          </button>
        ))}
      </div>
      <div className="mx-3 mt-2 rounded-[10px] bg-fill-2 px-3 py-3">
        <div className={info.className}>{t(info.sample)}</div>
        <div className="mt-1 text-[10px] text-label-4">
          {eff.size % 1 === 0 ? eff.size : eff.size.toFixed(1)} px · {eff.weight}
        </div>
      </div>
      <Row label={t("Size")}>
        <div className="flex w-48 items-center gap-2">
          <Slider
            label={t("Size")}
            value={axis.size}
            min={-4}
            max={8}
            step={0.5}
            onChange={(size) => setAxis({ size })}
          />
          <span className="tabular w-16 text-right text-caption text-label-3">{formatSize(axis.size)}</span>
        </div>
      </Row>
      <Row label={t("Weight")}>
        <div className="flex w-48 items-center gap-2">
          <Slider
            label={t("Weight")}
            value={axis.weight}
            min={-300}
            max={300}
            step={50}
            onChange={(weight) => setAxis({ weight })}
          />
          <span className="tabular w-16 text-right text-caption text-label-3">{formatWeight(axis.weight)}</span>
        </div>
      </Row>
      <div className="flex items-center justify-end gap-2 px-3 pt-1 pb-2">
        <Button onClick={() => updateSettings({ typography: DEFAULT_TYPOGRAPHY })}>{t("Reset font")}</Button>
      </div>
    </Group>
  );
}

/** Game overlay: live look, what to show, and how the values are drawn. */
function GamingSettings() {
  const g = settings.use().gaming;
  const setG = (patch: Partial<Settings["gaming"]>) => updateSettings((cur) => ({ gaming: { ...cur.gaming, ...patch } }));
  const left = g.showFps || g.showCpu;
  const right = g.showGpu || g.showRam;
  const previewBars = [g.showCpu ? 37 : null, g.showGpu ? 48 : null, g.showRam ? 69 : null].filter(
    (value): value is number => value !== null,
  );
  const flags: { key: "showFps" | "showCpu" | "showTemps" | "showGpu" | "showRam"; label: string }[] = [
    { key: "showFps", label: "FPS" },
    { key: "showCpu", label: "CPU" },
    { key: "showTemps", label: t("Temperatures") },
    { key: "showGpu", label: "GPU" },
    { key: "showRam", label: "RAM" },
  ];
  const styles: { value: Settings["gaming"]["style"]; label: string }[] = [
    { value: "text", label: t("Text") },
    { value: "bars", label: t("Bars") },
  ];
  return (
    <>
    <Group title={t("Gaming look")} id="settings-gaming">
      <div className="px-3 pt-3 pb-2">
        <div className="relative flex h-16 items-center justify-center overflow-hidden rounded-[10px] bg-fill-2 px-2">
          <span className="absolute top-1.5 right-2 z-10 text-[9px] font-semibold tracking-wide text-label-4 uppercase">
            {g.mode === "games" ? t("On") : t("Off")}
          </span>
          <div
            className={`flex w-fit max-w-full items-center justify-center gap-1.5 rounded-full bg-black px-[10px] text-white ${
              g.mode === "games" ? "" : "opacity-50"
            }`}
            style={{ height: 30 }}
          >
            {left && (
              <div className="flex shrink-0 items-center gap-2">
                {g.showFps && <FpsStat f={{ value: 64, error: null }} preview />}
                {g.showCpu && (
                  <GamingStat label="CPU" value={37} temp={g.showTemps ? 28 : null} kind={g.style === "bars" ? "text" : g.style} preview />
                )}
              </div>
            )}
            {left && right && g.divider && <span aria-hidden className="h-3 w-px shrink-0 self-center bg-white/15" />}
            {g.style === "bars" && previewBars.length > 0 && <GamingBars values={previewBars} />}
            {right && (
              <div className="flex shrink-0 items-center gap-2">
                {g.showGpu && (
                  <GamingStat label="GPU" value={48} temp={g.showTemps ? 81 : null} kind={g.style === "bars" ? "text" : g.style} preview />
                )}
                {g.showGpu && g.showRam && <span aria-hidden className="h-3 w-px shrink-0 self-center bg-white/15" />}
                {g.showRam && <GamingStat label="RAM" value={69} kind={g.style === "bars" ? "text" : g.style} preview />}
              </div>
            )}
            {!left && !right && <span aria-hidden className="size-1 rounded-full bg-white/40" />}
          </div>
        </div>
      </div>
      <div className="px-3 pt-1 pb-1 text-footnote font-medium text-label-2">{t("Show")}</div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 px-3 pb-2">
        {flags.map((flag) => (
          <div key={flag.key} className="flex min-h-6 items-center justify-between gap-2">
            <span className="text-caption font-medium text-label-2">{flag.label}</span>
            <Switch
              label={flag.label}
              checked={g[flag.key]}
              onChange={(on) => setG({ [flag.key]: on } as Partial<Settings["gaming"]>)}
            />
          </div>
        ))}
      </div>
      <div className="px-3 pb-2">
        <div className="mb-1.5 text-footnote font-medium text-label-2">{t("Stat style")}</div>
        <div className="grid grid-cols-2 gap-1.5">
          {styles.map((style) => (
            <button
              key={style.value}
              type="button"
              onClick={() => setG({ style: style.value })}
              className={`relative overflow-hidden rounded-[10px] border p-1 transition-colors ${
                g.style === style.value ? "border-label bg-fill-2" : "border-separator bg-fill-1 hover:bg-fill-2"
              }`}
            >
              <div className="flex h-8 items-center justify-center rounded-[7px] bg-black">
                <GamingStat label="CPU" value={37} kind={style.value} preview />
              </div>
              <div className="mt-1 text-center text-[9px] font-medium text-label">{style.label}</div>
              {g.style === style.value && <SelectedDot className="absolute top-1.5 right-1.5" />}
            </button>
          ))}
        </div>
      </div>
      <Row label={t("Divider line")}>
        <Switch label={t("Divider line")} checked={g.divider} onChange={(divider) => setG({ divider })} />
      </Row>

    </Group>
    <Group title={t("Gaming mode")} id="settings-gaming-mode">
      <Row
        label={t("Notch in games")}
        status={g.hideInGames ? t("Hidden while a game is foreground") : undefined}
      >
        <Switch
          label={t("Notch in games")}
          checked={!g.hideInGames}
          onChange={(on) => setG({ hideInGames: !on })}
        />
      </Row>
      <Row label={t("Gaming overlay")}>
        <Switch
          label={t("Gaming overlay")}
          checked={g.mode === "games"}
          onChange={(on) => setG({ mode: on ? "games" : "off" })}
        />
      </Row>
    </Group>
    {g.mode === "games" && <GamingApps />}
    </>
  );
}

/** Rendering mode and FPS access: all performance switches in one place. */
function Performance() {
  const a = settings.use().appearance;
  const [restarting, setRestarting] = useState(false);
  const [hoverMotion, setHoverMotion] = useState(false);
  const restartWith = async (run: () => Promise<void>, revert: () => void) => {
    if (restarting) return;
    if (!isNative) return;
    setRestarting(true);
    try {
      await run();
      await relaunch();
    } catch {
      revert();
      setRestarting(false);
    }
  };
  const rendering: "cpu" | "igpu" | "dgpu" = !a.gpuAcceleration ? "cpu" : a.gpuPreference === "igpu" ? "igpu" : "dgpu";
  const setRendering = (mode: "cpu" | "igpu" | "dgpu") => {
    const gpu = mode !== "cpu";
    updateSettings({
      appearance: { ...a, gpuAcceleration: gpu, gpuPreference: gpu ? mode : a.gpuPreference },
    });
    void restartWith(
      () => invoke("set_rendering", { mode }),
      () => updateSettings({ appearance: { ...a } }),
    );
  };
  return (
    <>
      <Group title={t("Motion")} id="settings-motion">
        <Row label={t("Animation")}>
          <Segmented
            id="motion-style"
            size="sm"
            value={a.motionStyle}
            onChange={(motionStyle) => updateSettings({ appearance: { ...a, motionStyle: motionStyle as Settings["appearance"]["motionStyle"] } })}
            options={[
              { value: "snappy", label: t("Snappy") },
              { value: "smooth", label: t("Smooth") },
              { value: "relaxed", label: t("Relaxed") },
            ]}
          />
        </Row>
        <div className="px-3 pt-2 pb-3">
          <div
            className="flex h-16 items-center justify-center rounded-[10px] bg-fill-2"
            onPointerEnter={() => setHoverMotion(true)}
            onPointerLeave={() => setHoverMotion(false)}
          >
            <motion.div
              className="rounded-full bg-notch"
              initial={false}
              animate={
                !hoverMotion || a.motion === 0
                  ? { width: 92, height: 14 }
                  : { width: [92, 150, 92], height: [14, 30, 14] }
              }
              transition={
                !hoverMotion || a.motion === 0
                  ? { duration: 0 }
                  : {
                      duration:
                        (2.4 - (a.motion / 100) * 1.2) *
                        (a.motionStyle === "snappy" ? 0.78 : a.motionStyle === "relaxed" ? 1.35 : 1),
                      repeat: Infinity,
                      repeatType: "reverse",
                      ease: [0.23, 1, 0.32, 1],
                    }
              }
              style={{ borderRadius: 999 }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between text-caption font-medium text-label-2">
            <span>{t("Motion intensity")}</span>
            <span className="tabular text-label-3">{a.motion}%</span>
          </div>
          <Slider
            label={t("Motion intensity")}
            value={a.motion}
            min={0}
            max={100}
            step={5}
            onChange={(motion) => updateSettings({ appearance: { ...a, motion } })}
          />
          <div className="mt-1 flex justify-between text-[10px] font-medium text-label-4">
            <span>{t("Off")}</span>
            <span>{t("Reduced")}</span>
            <span>{t("Full")}</span>
          </div>
        </div>
      </Group>
      <Group title={t("Performance")} id="settings-performance">
        <Row
          label={restarting ? t("Restarting WinZal...") : t("Rendering")}
          status={
            rendering === "cpu"
              ? t("Recommended for games on this laptop")
              : rendering === "igpu"
                ? t("iGPU: turn off Notch in games if it stutters")
                : t("Discrete GPU: frees the iGPU")
          }
        >
          <Segmented
            id="performance-rendering"
            size="sm"
            value={rendering}
            onChange={(mode) => setRendering(mode as "cpu" | "igpu" | "dgpu")}
            options={[
              { value: "cpu", label: "CPU" },
              { value: "igpu", label: "iGPU" },
              { value: "dgpu", label: "dGPU" },
            ]}
          />
        </Row>
        <FpsUnlockRow />
        <PowerModesRow />
      </Group>
    </>
  );
}

/** Genshin is always included; the input adds a custom .exe. */
function GamingApps() {
  const gaming = settings.use().gaming;
  const [manual, setManual] = useState("");
  const genshin = ["genshinimpact.exe", "yuanshen.exe"];
  const custom = gaming.apps.filter((id) => !genshin.includes(id.toLowerCase()));
  const addManual = () => {
    const name = manual.trim().replace(/^.*[\\/]/, "").toLowerCase();
    if (!name) return;
    const id = name.endsWith(".exe") ? name : `${name}.exe`;
    if (!genshin.includes(id) && !gaming.apps.some((item) => item.toLowerCase() === id)) {
      updateSettings((cur) => ({ gaming: { ...cur.gaming, apps: [...cur.gaming.apps, id] } }));
    }
    setManual("");
  };
  const remove = (id: string) => updateSettings((cur) => ({ gaming: { ...cur.gaming, apps: cur.gaming.apps.filter((item) => item !== id) } }));

  return (
    <Group title={t("Games")} id="settings-gaming-apps">
      <Row label="Genshin Impact">
        <SelectedDot />
      </Row>
      {custom.map((id) => (
        <Row key={id} label={friendlyAppName(id)}>
          <button
            type="button"
            aria-label={t("Remove")}
            onClick={() => remove(id)}
            className="pressable flex size-6 items-center justify-center rounded-full bg-fill-2 text-label-3 hover:text-label"
          >
            <X size={12} weight="bold" />
          </button>
        </Row>
      ))}
      <Row label={t("Custom .exe")}>
        <div className="flex items-center gap-1.5">
          <TextField value={manual} onChange={setManual} onSubmit={addManual} placeholder="game.exe" width="w-32" />
          <Button onClick={addManual}>{t("Add")}</Button>
        </div>
      </Row>
    </Group>
  );
}

function friendlyAppName(id: string): string {
  return id
    .replace(/\.exe$/i, "")
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Presentation mode: one switch, plus automatic while the screen is recorded or shared. */
function Presentation() {
  const { auto, hideCapture } = settings.use().presentation;
  const presenting = usePresenting();
  const recording = privacy.use().screen;
  return (
    <Group title={t("Presentation mode")} id="settings-presentation">
      <Row
        label={t("Presentation mode")}
      >
        <Switch label={t("Presentation mode")} checked={presenting} onChange={togglePresentation} />
      </Row>
      <Row label={t("While recording the screen")}>
        <Switch
          label={t("While recording the screen")}
          checked={auto}
          onChange={(on) => updateSettings((cur) => ({ presentation: { ...cur.presentation, auto: on } }))}
        />
      </Row>
      <Row label={t("Hide from screen capture")} status={t("OBS won't record the notch. Ctrl+Alt+H.")}>
        <Switch
          label={t("Hide from screen capture")}
          checked={hideCapture}
          onChange={(on) => updateSettings((cur) => ({ presentation: { ...cur.presentation, hideCapture: on } }))}
        />
      </Row>
      {auto && recording && !presenting && (
        <Row label={t("Off for this recording")} />
      )}
    </Group>
  );
}

const discordStatus: Record<string, string> = {
  off: "Off – turn on the “Discord” tool",
  "no-config": "Client ID and secret missing",
  "no-client": "Discord isn't running",
  connecting: "Connecting …",
  authorizing: "Confirm in Discord",
  ready: "Connected",
  error: "Error",
};

/** Discord call: your own app in the developer portal (the only way Discord grants voice scopes). */
function Discord() {
  const s = settings.use();
  const state = discordState.use();
  const [id, setId] = useState(s.discord.clientId);
  const [name, setName] = useState(s.discord.appName);
  const save = () => updateSettings((cur) => ({ discord: { ...cur.discord, clientId: id.trim() } }));
  const saveName = () => updateSettings((cur) => ({ discord: { ...cur.discord, appName: name.trim() } }));
  return (
    <>
      <Group title={t("Rich Presence")} id="settings-discord">
        <Row label={t("Rich Presence")}>
          <Switch
            label={t("Rich Presence")}
            checked={s.discord.presence}
            onChange={(presence) => updateSettings((cur) => ({ discord: { ...cur.discord, presence } }))}
          />
        </Row>
        {s.discord.presence && (
          <>
            <Row label={t("Shown after “Listening to”")}>
              <Segmented<"title" | "artist" | "app">
                id="discord-status"
                size="sm"
                value={s.discord.statusLine}
                onChange={(statusLine) => updateSettings((cur) => ({ discord: { ...cur.discord, statusLine } }))}
                options={[
                  { value: "title", label: t("Song") },
                  { value: "artist", label: t("Artist") },
                  { value: "app", label: t("App name") },
                ]}
              />
            </Row>
            <Row label={t("App name")}>
              <div className="flex items-center gap-1.5">
                <TextField value={name} onChange={setName} onSubmit={saveName} placeholder="WinZal" width="w-40" />
                {name.trim() !== s.discord.appName && <Button onClick={saveName}>{t("Save")}</Button>}
              </div>
            </Row>
          </>
        )}
      </Group>
      <Group title={t("Connection")} id="settings-discord-connection">
        <Row label={t("Status")} error={state.error ? tBackend(state.error) : undefined}>
          <span className={`text-caption ${state.status === "ready" ? "text-green" : "text-label-2"}`}>
            {t(discordStatus[state.status] ?? state.status)}
          </span>
        </Row>
        <Row label={t("Client ID")}>
          <div className="flex items-center gap-1.5">
            <TextField value={id} onChange={setId} onSubmit={save} placeholder="123456789012345678" width="w-40" />
            {id.trim() !== s.discord.clientId && <Button onClick={save}>{t("Save")}</Button>}
          </div>
        </Row>
        <SecretRow name="discord.secret" label={t("Client secret")} onSaved={reconnectDiscord} />
      </Group>
    </>
  );
}

const durations: { value: string; label: string }[] = [
  { value: "0", label: "1×" },
  { value: "5", label: "5 s" },
  { value: "15", label: "15 s" },
  { value: "30", label: "30 s" },
  { value: "-1", label: "Until stopped" },
];

/** Timer alarm: sound, volume, duration, with preview. */
function Alarm() {
  const a = settings.use().alarm;
  const [previewing, setPreviewing] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const set = (patch: Partial<typeof a>) => updateSettings((cur) => ({ alarm: { ...cur.alarm, ...patch } }));

  const preview = (next = a) => {
    window.clearTimeout(timer.current);
    playAlarm(next.sound, next.volume, 0);
    setPreviewing(true);
    timer.current = window.setTimeout(() => setPreviewing(false), 2500);
  };
  useEffect(() => () => stopAlarm(), []);

  return (
    <Group id="settings-alarm">
      <Row label={t("Alarm sound")}>
        <div className="flex items-center gap-1.5">
          <button
            aria-label={previewing ? t("Stop") : t("Preview")}
            title={previewing ? t("Stop") : t("Preview")}
            onClick={() => {
              if (!previewing) return preview();
              stopAlarm();
              setPreviewing(false);
            }}
            className="pressable pressable-fill flex size-7 items-center justify-center rounded-full bg-fill-2 text-label"
          >
            {previewing ? <Stop size={11} weight="fill" /> : <MediaPlayIcon size={11} />}
          </button>
          <Select
            width="w-36"
            value={a.sound}
            onChange={(sound) => {
              set({ sound });
              preview({ ...a, sound });
            }}
            options={alarmSounds.map((o) => ({ ...o, label: t(o.label) }))}
          />
        </div>
      </Row>
      <Row label={t("Volume")}>
        <div className="flex w-52 items-center gap-2">
          <Slider label={t("Volume")} value={Math.round(a.volume * 100)} min={5} max={100} step={5} onChange={(v) => set({ volume: v / 100 })} />
          <span className="tabular w-8 text-right text-caption text-label-2">{Math.round(a.volume * 100)}</span>
        </div>
      </Row>
      <Row label={t("Duration")}>
        <Segmented id="alarm-duration" size="sm" value={String(a.duration)} onChange={(v) => set({ duration: Number(v) as AlarmDuration })} options={durations.map((o) => ({ ...o, label: t(o.label) }))} />
      </Row>
    </Group>
  );
}

/** FPS without admin: a tiny elevated helper owns the ETW session. */
function PowerModesRow() {
  const s = settings.use();
  const modes = s.gaming.powerModes ?? "loq";
  const loq = modes === "loq";
  return (
    <Row
      label={t("Power modes")}
      status={loq ? t("Loq: Saver, Balanced, Best performance and Custom") : t("Universal: the Windows modes only")}
    >
      <Segmented
        id="performance-power-modes"
        size="sm"
        value={modes}
        onChange={(value) => updateSettings({ gaming: { ...s.gaming, powerModes: value as "universal" | "loq" } })}
        options={[
          { value: "loq", label: "LOQ" },
          { value: "universal", label: t("Universal") },
        ]}
      />
    </Row>
  );
}

function FpsUnlockRow() {
  const [state, setState] = useState<"idle" | "busy" | "ok" | "relogin" | "cancelled" | "failed">("idle");
  // Keep the row unlocked after closing Settings while the helper is still alive.
  useEffect(() => {
    let alive = true;
    void fpsHelperReady().then((ready) => {
      if (alive && ready) setState("ok");
    });
    return () => {
      alive = false;
    };
  }, []);
  return (
    <Row label={t("FPS & CPU temperature")}>
      {state === "ok" || state === "relogin" ? (
        <SelectedDot size={8} />
      ) : (
        <Button
          disabled={state === "busy"}
          onClick={() => {
            setState("busy");
            void unlockFps().then((result) => {
              setState(result);
              if (result === "ok") void fetchFps().then((r) => fps.set({ value: r.fps, error: r.error }));
            });
          }}
        >
          {t("Unlock")}
        </Button>
      )}
    </Row>
  );
}

/** Weather location: automatic via IP or fixed, right here without opening the weather tool. */
/** Live demo for the two notification surfaces. */
function NotificationsDemo() {
  const on = settings.use().notifications;
  const hideBanners = settings.use().hideWindowsBanners;
  return (
    <Group title={t("Notifications")} id="settings-notifications">
      <Row label={t("Notifications")}>
        <Switch
          label={t("Notifications")}
          checked={on}
          onChange={(notifications) => updateSettings({ notifications })}
        />
      </Row>
      <Row label={t("Preview")}>
        <div className="flex items-center gap-1.5">
          <Button onClick={previewIsland} disabled={!on}>{t("Island")}</Button>
          <Button onClick={previewTimer} disabled={!on}>{t("Timer")}</Button>
          <Button onClick={previewDiscord} disabled={!on}>Discord</Button>
        </div>
      </Row>
      <WindowsToastsRow enabled={on} />
      <Row label={t("Windows banners")}>
        <Switch
          label={t("Hide Windows banners")}
          checked={hideBanners}
          onChange={(hidden) => {
            updateSettings({ hideWindowsBanners: hidden });
            void systemControls
              .setWindowsBanners(hidden)
              .then((actual) => updateSettings({ hideWindowsBanners: actual }))
              .catch(() => updateSettings({ hideWindowsBanners: !hidden }));
          }}
        />
      </Row>
    </Group>
  );
}

function WindowsToastsRow({ enabled }: { enabled: boolean }) {
  const [status, setStatus] = useState<ToastAccess | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void toastAccess().then(setStatus).catch(() => setStatus("unavailable"));
  }, []);
  const label = !enabled
    ? t("Off")
    : status === "allowed"
      ? t("On")
      : status === "denied"
        ? t("Denied")
        : status === "unavailable"
          ? t("Unavailable")
          : t("Off");
  const enable = async () => {
    setBusy(true);
    try {
      setStatus(await requestToastAccess());
    } catch {
      setStatus("unavailable");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row label={t("Windows toasts")}>
      <div className="flex items-center gap-1.5">
        <span className={`text-caption ${enabled && status === "allowed" ? "text-green" : "text-label-3"}`}>{label}</span>
        {enabled && (status === "denied" || status === "unavailable") ? (
          <Button onClick={() => void invoke("open_uri", { uri: "ms-settings:privacy-notifications" })}>
            {t("Open settings")}
          </Button>
        ) : enabled && status !== "allowed" ? (
          <Button onClick={() => void enable()} disabled={busy}>
            {t("Enable")}
          </Button>
        ) : null}
      </div>
    </Row>
  );
}

function Weather() {
  const { weather: w } = settings.use();
  const [searching, setSearching] = useState(false);
  return (
    <Group title={t("Weather")} id="settings-weather">
      <Row label={t("Location")}>
        <Segmented<"auto" | "manual">
          id="weather-mode"
          size="sm"
          value={!w || w.auto ? "auto" : "manual"}
          onChange={(m) => {
            if (m === "auto") {
              setSearching(false);
              void detectPlace(true);
            } else setSearching(true);
          }}
          options={[
            { value: "auto", label: t("Automatic") },
            { value: "manual", label: t("Manual") },
          ]}
        />
      </Row>
      <Row label={t("City")}>
        <Button onClick={() => setSearching((v) => !v)}>{w?.name ?? t("Detecting …")}</Button>
      </Row>
      <AnimatePresence initial={false}>
        {searching && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={fade} className="overflow-hidden">
            <div className="p-2">
              <PlaceSearch compact canCancel onDone={() => setSearching(false)} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Group>
  );
}

/** Show/hide tools and drag to reorder. At least one stays on. */
function Tools() {
  const s = settings.use();
  const enabledCount = s.tools.filter((x) => x.enabled).length;
  const [dragging, setDragging] = useState<string | null>(null);

  return (
    <Group>
      <Reorder.Group
        as="div"
        axis="y"
        values={s.tools.map((x) => x.id)}
        onReorder={(ids: string[]) => updateSettings((cur) => ({ tools: ids.map((id) => cur.tools.find((x) => x.id === id)!) }))}
        className="divide-y divide-separator"
      >
        {s.tools.map((tool) => {
          const tab = tabs.find((x) => x.id === tool.id);
          if (!tab) return null;
          return (
            <Reorder.Item
              key={tool.id}
              value={tool.id}
              as="div"
              transition={springs.snappy}
              onDragStart={() => setDragging(tool.id)}
              onDragEnd={() => setDragging(null)}
              whileDrag={{ scale: 1.02 }}
              className={`group relative flex h-9 cursor-grab items-center gap-2.5 px-3 active:cursor-grabbing ${
                dragging === tool.id ? "z-10 rounded-[10px] bg-elevated shadow-[0_6px_18px_rgb(0_0_0/0.45)]" : ""
              }`}
            >
              <DotsSixVertical size={13} weight="bold" className="-ml-1 text-label-4 transition-colors group-hover:text-label-3" />
              <tab.icon size={15} weight="bold" className={tool.enabled ? "text-label-2" : "text-label-4"} />
              <span className={`flex-1 text-body select-none ${tool.enabled ? "text-label" : "text-label-3"}`}>{t(tab.label)}</span>
              <div onPointerDown={(e) => e.stopPropagation()}>
                <Switch
                  label={t(tab.label)}
                  checked={tool.enabled}
                  onChange={(enabled) => {
                    if (!enabled && enabledCount <= 1) return;
                    updateSettings((cur) => ({ tools: cur.tools.map((x) => (x.id === tool.id ? { ...x, enabled } : x)) }));
                  }}
                />
              </div>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
    </Group>
  );
}

/**
 * Field for a key. Stored values are never read back, it only shows
 * "saved ✓". Typing a new one overwrites it, saving empty deletes it.
 */
function SecretRow({ name, label, onSaved }: { name: SecretName; label: string; onSaved?: () => void }) {
  const [stored, setStored] = useState(false);
  const [value, setValue] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue("");
    setError(null);
    void secrets.has(name).then(setStored);
  }, [name]);

  const save = async () => {
    setError(null);
    try {
      await secrets.set(name, value);
      setStored(!!value.trim());
      setValue("");
      setSaved(true);
      setTimeout(() => setSaved(false), 1400);
      onSaved?.();
    } catch (e) {
      setError(tBackend(String(e)));
    }
  };

  return (
    <Row label={label} error={error ?? undefined}>
      <div className="flex items-center gap-1.5">
        <AnimatePresence>
          {(saved || (stored && !value)) && (
            <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={fade}>
              <SelectedDot size={7} />
            </motion.span>
          )}
        </AnimatePresence>
        <TextField
          secret
          value={value}
          onChange={(v) => {
            setValue(v);
            setError(null);
          }}
          onSubmit={() => void save()}
          placeholder={stored ? t("Saved") : t("Paste")}
          width="w-40"
        />
        {(value || stored) && (
          <Button onClick={() => void save()} disabled={!value && !stored}>
            {value ? t("Save") : t("Delete")}
          </Button>
        )}
      </div>
    </Row>
  );
}
