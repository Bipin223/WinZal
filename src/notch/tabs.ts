import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import {
  ArrowsLeftRight,
  CheckCircle,
  ClipboardText,
  CloudSun,
  Cpu,
  GearSix,
  SquaresFour,
  MusicNotesSimple,
  NotePencil,
  Record,
  Timer,
  Tray,
  type Icon,
} from "@phosphor-icons/react";
import { ChatBubbleIcon } from "../ui/ChatBubbleIcon";
import { VaultDockIcon } from "../ui/glyphs";
import { DiscordLogo } from "../ui/brands";
import { OverviewView } from "../features/overview/OverviewView";
import { AppsIcon } from "../features/apps/AppsIcon";

// Heavy tools load on first open (a local chunk during the notch morph) instead
// of sitting parsed in the renderer for the whole session.
const AppsView = lazy(() => import("../features/apps/AppsView").then((m) => ({ default: m.AppsView })));
const NowPlayingView = lazy(() => import("../features/now-playing/NowPlayingView").then((m) => ({ default: m.NowPlayingView })));
const TimerView = lazy(() => import("../features/timer/TimerView").then((m) => ({ default: m.TimerView })));
const TodosView = lazy(() => import("../features/todos/TodosView").then((m) => ({ default: m.TodosView })));
const NotesView = lazy(() => import("../features/notes/NotesView").then((m) => ({ default: m.NotesView })));
const ClipboardView = lazy(() => import("../features/clipboard/ClipboardView").then((m) => ({ default: m.ClipboardView })));
const ShelfView = lazy(() => import("../features/shelf/ShelfView").then((m) => ({ default: m.ShelfView })));
const AskView = lazy(() => import("../features/ask/AskView").then((m) => ({ default: m.AskView })));
const ConvertView = lazy(() => import("../features/convert/ConvertView").then((m) => ({ default: m.ConvertView })));
const WeatherView = lazy(() => import("../features/weather/WeatherView").then((m) => ({ default: m.WeatherView })));
const SystemView = lazy(() => import("../features/system/SystemView").then((m) => ({ default: m.SystemView })));
const DiscordView = lazy(() => import("../features/discord/DiscordView").then((m) => ({ default: m.DiscordView })));
const RecordingView = lazy(() => import("../features/recording/RecordingView").then((m) => ({ default: m.RecordingView })));
const VaultView = lazy(() => import("../features/vault/VaultView").then((m) => ({ default: m.VaultView })));
const SettingsView = lazy(() => import("../features/settings/SettingsView").then((m) => ({ default: m.SettingsView })));


/**
 * Registry of all tools in the open notch. New tool = new entry here
 * + ID in `TOOL_IDS` (src/settings/store.ts). Visibility and order
 * are up to the user in the settings.
 *
 * `size` is the open notch size for this tool (incl. header and dock);
 * the shape morphs there on tab switch. Max. 740 × 540 (window size).
 * Tools can grow it at runtime: `requestSize` (src/notch/size.ts).
 */
export interface NotchTab {
  id: string;
  label: string;
  icon: Icon;
  size: { w: number; h: number };
  View: ComponentType | LazyExoticComponent<ComponentType>;
}

export const tabs: NotchTab[] = [
  { id: "overview", label: "Overview", icon: SquaresFour, size: { w: 520, h: 296 }, View: OverviewView },
  { id: "apps", label: "Apps", icon: AppsIcon as unknown as Icon, size: { w: 520, h: 380 }, View: AppsView },
  { id: "media", label: "Now Playing", icon: MusicNotesSimple, size: { w: 520, h: 232 }, View: NowPlayingView },
  { id: "timer", label: "Timer", icon: Timer, size: { w: 520, h: 192 }, View: TimerView },
  { id: "todos", label: "To-Dos", icon: CheckCircle, size: { w: 520, h: 276 }, View: TodosView },
  { id: "notes", label: "Note", icon: NotePencil, size: { w: 520, h: 260 }, View: NotesView },
  { id: "clipboard", label: "Clipboard", icon: ClipboardText, size: { w: 600, h: 236 }, View: ClipboardView },
  { id: "shelf", label: "Shelf", icon: Tray, size: { w: 560, h: 236 }, View: ShelfView },
  { id: "ask", label: "Ask", icon: ChatBubbleIcon as unknown as Icon, size: { w: 560, h: 440 }, View: AskView },
  { id: "convert", label: "Converter", icon: ArrowsLeftRight, size: { w: 520, h: 290 }, View: ConvertView },
  { id: "weather", label: "Weather", icon: CloudSun, size: { w: 520, h: 250 }, View: WeatherView },
  { id: "system", label: "Hardware", icon: Cpu, size: { w: 600, h: 248 }, View: SystemView },
  { id: "discord", label: "Discord", icon: DiscordLogo, size: { w: 520, h: 210 }, View: DiscordView },
  { id: "recording", label: "Recording", icon: Record, size: { w: 520, h: 260 }, View: RecordingView },
  { id: "vault", label: "Vault", icon: VaultDockIcon as unknown as Icon, size: { w: 560, h: 324 }, View: VaultView },
];

/** Settings: reached via the gear, not in the tool bar. */
export const settingsTab: NotchTab = { id: "settings", label: "Settings", icon: GearSix, size: { w: 660, h: 460 }, View: SettingsView };

export function findTab(id: string): NotchTab | undefined {
  return id === settingsTab.id ? settingsTab : tabs.find((t) => t.id === id);
}
