import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Copy,
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileDoc,
  FilePdf,
  FileVideo,
  FileXls,
  Files,
  Folder,
  ImageSquare,
  LinkSimple,
  PushPin,
  TextAa,
  Trash,
  X,
  type Icon,
} from "@phosphor-icons/react";
import { fade, springs } from "../../design/motion";
import { HeaderActions, HeaderButton } from "../../notch/header";
import { MAX_SIZE, requestSize } from "../../notch/size";
import { findTab } from "../../notch/tabs";
import { clipboard, useClipboard, type ClipItem } from "../../platform/clipboard";
import { beginDragOut, drop, endDragOut, pasteFiles } from "../../platform/drop";
import { startDrag } from "../../platform/dragOut";
import { Redacted, Segmented } from "../../ui/controls";
import { AskAIPill, CardActionCapsule, CardCapsuleButton, CardExpandButton, CopyCheck } from "../../ui/CardActions";
import { ImagePreviewPane, type LoadedImagePreview } from "../../ui/ImagePreview";
import { usePresenting } from "../privacy/store";
import { askAI } from "../ask/handoff";
import { t } from "../../i18n";

const kindIcon: Record<ClipItem["kind"], Icon> = {
  text: TextAa,
  link: LinkSimple,
  image: ImageSquare,
  files: Files,
};

type Filter = "all" | "text" | "link" | "image" | "files";
const filters: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "text", label: "Text" },
  { value: "link", label: "Links" },
  { value: "image", label: "Images" },
  { value: "files", label: "Files" },
];

/** Height of the card row; the image preview attaches below it. */
const ROW_H = 146;
const PREVIEW_MAX_H = 290;
/** Gap + row below the image (size, buttons). */
const PREVIEW_CHROME = 46;

type LoadedPreview = LoadedImagePreview;

/**
 * History as a horizontal card row, newest on the left. The wheel scrolls sideways,
 * edges fade out. Click copies back, × removes.
 * Images: click opens a large preview; the notch grows down smoothly for it.
 */
export function ClipboardView() {
  const all = useClipboard();
  const now = useNow(30_000);
  const scroller = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [previewId, setPreviewId] = useState<number | null>(null);
  const items = filter === "all" ? all : all.filter((i) => i.kind === filter || (filter === "image" && !!i.thumbnail));
  const hidden = usePresenting();
  const preview = usePreview(hidden ? null : previewId);

  // Dropping files/images here copies them, so they show up at the top of the
  // history immediately (that is what a user expects on this tool).
  useEffect(() => {
    const unsub = drop.subscribe(() => {
      const s = drop.get();
      if (s.dropped?.length) {
        setDropping(false);
        void pasteFiles();
      } else if (s.text) {
        setDropping(false);
        void navigator.clipboard.writeText(s.text).catch(() => {});
        drop.set((x) => ({ ...x, text: null }));
      } else {
        setDropping(s.dragging);
      }
    });
    return unsub;
  }, []);

  // Drop the preview when its entry disappears or the presentation mode starts.
  useEffect(() => {
    if (previewId !== null && (hidden || !all.some((i) => i.id === previewId))) setPreviewId(null);
  }, [all, previewId, hidden]);

  // Vertical wheel → horizontal scroll.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [all.length === 0]);

  const copy = async (id: number) => {
    // Presentation mode hides previews; it must not copy them blindly either.
    if (hidden) return;
    await clipboard.copy(id);
    setCopied(id);
    scroller.current?.scrollTo({ left: 0, behavior: "smooth" });
    window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1200);
  };

  const askAbout = async (item: ClipItem) => {
    if (item.kind === "image") {
      const full = await clipboard.preview(item.id).catch(() => null);
      askAI({
        id: `clipboard-${item.id}`,
        kind: "image",
        title: t("Clipboard image"),
        detail: item.text,
        image: full?.src ?? item.thumbnail ?? undefined,
      });
      return;
    }
    if (item.kind === "text" || item.kind === "link") {
      askAI({
        id: `clipboard-${item.id}`,
        kind: "text",
        title: item.kind === "link" ? t("Clipboard link") : t("Clipboard text"),
        detail: item.text.slice(0, 80),
        text: item.text,
      });
      return;
    }
    askAI({
      id: `clipboard-${item.id}`,
      kind: "file",
      title: item.text.split("\n")[0] || t("Clipboard files"),
      detail: t("Clipboard files"),
      text: item.text,
    });
  };

  if (all.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-0.5 pb-2">
        <span className={`text-body ${dropping ? "text-label" : "text-label-2"}`}>
          {dropping ? t("Release to add to the clipboard") : t("Nothing copied yet")}
        </span>
        <span className="text-caption text-label-3">
          {dropping ? t("Files and images land here") : t("Text, links, images and files show up here")}
        </span>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <HeaderActions>
        <Segmented id="clip-filter" size="sm" value={filter} onChange={setFilter} options={filters.map((f) => ({ ...f, label: t(f.label) }))} />
        <HeaderButton
          label={t("Clear all except pins")}
          disabled={all.every((i) => i.pinned)}
          onClick={() => {
            setPreviewId(null);
            clipboard.clear();
          }}
        >
          <Trash size={14} weight="bold" />
        </HeaderButton>
      </HeaderActions>

      <div
        ref={scroller}
        className="flex shrink-0 gap-2 overflow-x-auto px-4 pt-1 [scrollbar-width:none]"
        style={{ height: ROW_H, maskImage: "linear-gradient(90deg, transparent, #000 12px, #000 calc(100% - 24px), transparent)" }}
      >
        {items.length === 0 && <div className="flex w-full items-center justify-center text-body text-label-3">{t("Nothing in this category")}</div>}
        <AnimatePresence initial={false} mode="popLayout">
          {items.map((item) => (
            <motion.div
              key={item.id}
              layout
              transition={springs.snappy}
              initial={{ opacity: 0, }}
              animate={{ opacity: 1, }}
              exit={{ opacity: 0, transition: fade }}
              className="group relative h-full w-[128px] shrink-0"
            >
              <Card
                item={item}
                now={now}
                hidden={hidden}
                copied={copied === item.id}
                selected={previewId === item.id}
                onClick={() => (item.thumbnail && !hidden ? setPreviewId((p) => (p === item.id ? null : item.id)) : void copy(item.id))}
              />
              {/* N1 · Frosted glass corner pill: capture order, 1 = first taken. */}
              <span
                aria-label={`Item ${item.id}`}
                className="pointer-events-none tabular absolute top-1.5 left-1.5 z-[8] flex h-[20px] min-w-[20px] items-center justify-center rounded-full border border-white/20 bg-black/70 px-1.5 text-[10.5px] font-bold text-white shadow-[0_2px_8px_rgba(0,0,0,0.45)] backdrop-blur-md transition-opacity duration-150 group-hover:opacity-0"
              >
                {item.id}
              </span>
              {item.pinned && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-1.5 right-1.5 z-[8] flex size-[18px] items-center justify-center rounded-full border border-[#ffd60a]/35 bg-black/65 text-[#ffd60a] transition-opacity duration-150 group-hover:opacity-0"
                >
                  <PushPin size={9} weight="fill" />
                </span>
              )}
              <CardActionCapsule className="pointer-events-none absolute top-1.5 left-1/2 z-10 -translate-x-1/2 -translate-y-0.5 opacity-0 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100">
                <CardCapsuleButton
                  label={item.pinned ? t("Unpin") : t("Pin")}
                  icon={PushPin}
                  weight={item.pinned ? "fill" : "bold"}
                  active={item.pinned}
                  onClick={() => clipboard.pin(item.id, !item.pinned)}
                />
                <CardCapsuleButton label={t("Copy")} icon={Copy} copied={copied === item.id} onClick={() => void copy(item.id)} />
                <CardCapsuleButton label={t("Remove")} icon={X} danger onClick={() => clipboard.remove(item.id)} />
              </CardActionCapsule>
              {!hidden && item.thumbnail && (
                <CardExpandButton
                  label={t("Preview")}
                  className="pointer-events-none absolute top-1/2 left-1/2 z-10 -translate-x-1/2 -translate-y-1/2 scale-90 opacity-0 group-hover:pointer-events-auto group-hover:scale-100 group-hover:opacity-100"
                  onClick={() => setPreviewId((p) => (p === item.id ? null : item.id))}
                />
              )}
              {!hidden && (
                <AskAIPill
                  className="pointer-events-none absolute bottom-1.5 left-1/2 z-10 -translate-x-1/2 translate-y-0.5 opacity-0 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100"
                  onClick={() => void askAbout(item)}
                />
              )}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      <AnimatePresence>
        {previewId !== null && preview && (
          <ImagePreviewPane key="preview" preview={preview} onCopy={() => void copy(previewId)} onClose={() => setPreviewId(null)} />
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * Loads the large preview and tells the notch the right height:
 * the image as large as its aspect ratio allows, at most PREVIEW_MAX_H tall.
 */
function usePreview(id: number | null): LoadedPreview | null {
  const [data, setData] = useState<LoadedPreview | null>(null);
  useEffect(() => {
    if (id === null) {
      setData(null);
      requestSize("clipboard", null);
      return;
    }
    let alive = true;
    void clipboard.preview(id).then((p) => {
      if (!alive || !p) return;
      const base = findTab("clipboard")!.size;
      // As tall as possible without growing past the window.
      const h = Math.min(PREVIEW_MAX_H, MAX_SIZE.h - base.h - PREVIEW_CHROME, ((base.w - 32) * p.height) / p.width);
      setData({ ...p, w: (h * p.width) / p.height, h });
      requestSize("clipboard", { w: base.w, h: base.h + h + PREVIEW_CHROME });
    });
    return () => {
      alive = false;
    };
  }, [id]);
  useEffect(() => () => requestSize("clipboard", null), []);
  return data;
}

function Card(props: { item: ClipItem; now: number; hidden: boolean; copied: boolean; selected: boolean; onClick: () => void }) {
  const { item, now, copied, hidden } = props;
  const KindIcon = kindIcon[item.kind];
  // Images and copied image files fill the card (not in presentation mode).
  const isImage = !!item.thumbnail && !hidden;

  // Drag starts right here, the same way it does for text.
  return (
    <button
      onClick={props.onClick}
      // Drag out on pointer-down. A drag is strictly a drag: it must not copy,
      // must not flash "Copied", and must not re-order or renumber the tile.
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        beginDragOut();
        void (async () => {
          const paths = await clipboard.dragFiles(item.id).catch(() => []);
          // Real files (an image is a PNG on disk) leave as files; text/link as text.
          await startDrag(paths.length > 0 ? { kind: "files", paths } : { kind: "text", text: item.text });
          endDragOut();
        })();
      }}
      title={hidden ? t("Hidden") : isImage ? t("Preview") : item.text}
      className={`pressable pressable-fill relative flex size-full flex-col justify-between overflow-hidden rounded-[14px] bg-fill-1 p-3 text-left ${
        props.selected ? "ring-2 ring-label ring-inset" : item.pinned ? "ring-1 ring-white/25 ring-inset" : ""
      }`}
    >
      {isImage && (
        <>
          <img src={item.thumbnail!} alt="" draggable={false} className="pointer-events-none absolute inset-0 size-full object-cover" />
          {/* Subtle top/bottom gradient so icon and time stay readable on any image. */}
          <div className="pointer-events-none absolute inset-0 z-[2] bg-gradient-to-b from-black/50 via-transparent to-black/45" />
        </>
      )}

      <div className="relative z-[3] flex items-center justify-between text-label-3">
        <KindIcon
          size={14}
          weight="bold"
          className={`transition-opacity duration-150 ${isImage ? "text-label" : ""} ${item.pinned ? "opacity-0" : "group-hover:opacity-0"}`}
        />
        <span className={`text-caption transition-opacity duration-150 group-hover:opacity-0 ${isImage ? "text-label-2" : ""}`}>
          {relative(item.copiedAt, now)}
        </span>
      </div>

      <div className={`relative z-[3] min-w-0 ${item.kind === "text" || item.kind === "link" ? "pt-7" : ""}`}>
        {hidden ? <Redacted lines={3} className="relative" /> : <Body item={item} />}
      </div>

      <AnimatePresence>
        {copied && (
          <motion.div
            className="absolute inset-0 flex items-center justify-center gap-1.5 bg-black/55 text-footnote font-medium text-white backdrop-blur-md"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            <CopyCheck size={14} /> {t("Copied")}
          </motion.div>
        )}
      </AnimatePresence>
    </button>
  );
}

function Body({ item }: { item: ClipItem }) {
  switch (item.kind) {
    case "image":
      return <p className="relative text-caption font-medium text-label-2 tabular">{item.text}</p>;
    case "files": {
      const names = item.text.split("\n");
      const FileIcon = item.folders === names.length ? Folder : fileIcon(names[0]);
      return (
        <div className="relative min-w-0">
          {!item.thumbnail && <FileIcon size={26} weight="duotone" className="mb-1.5 text-label-2" />}
          <p className="line-clamp-2 text-footnote font-medium text-label [overflow-wrap:anywhere]">{names[0]}</p>
          {names.length > 1 && <p className="text-caption text-label-3">{t("+{n} more", { n: names.length - 1 })}</p>}
        </div>
      );
    }
    case "link": {
      const { host, rest } = splitUrl(item.text);
      return (
        <div className="relative min-w-0">
          <p className="truncate text-footnote font-semibold text-link">{host}</p>
          {rest && <p className="line-clamp-2 text-caption text-label-3 [overflow-wrap:anywhere]">{rest}</p>}
        </div>
      );
    }
    default:
      return <p className="relative line-clamp-3 text-footnote text-label-2 [overflow-wrap:anywhere]">{item.text}</p>;
  }
}

const fileTypes: [RegExp, Icon][] = [
  [/\.pdf$/i, FilePdf],
  [/\.(docx?|odt|rtf|txt|md|pages)$/i, FileDoc],
  [/\.(xlsx?|csv|ods|numbers)$/i, FileXls],
  [/\.(zip|rar|7z|tar|gz)$/i, FileArchive],
  [/\.(mp3|wav|flac|m4a|ogg|aac)$/i, FileAudio],
  [/\.(mp4|mov|mkv|avi|webm)$/i, FileVideo],
  [/\.(png|jpe?g|webp|gif|bmp|heic|svg|ico)$/i, ImageSquare],
  [/\.(tsx?|jsx?|rs|py|cs|json|html?|css|ya?ml|toml|sh|ps1)$/i, FileCode],
];

function fileIcon(name: string): Icon {
  return fileTypes.find(([re]) => re.test(name))?.[1] ?? File;
}

/** "https://www.github.com/a/b?x" → host "github.com", rest "/a/b?x". */
function splitUrl(url: string): { host: string; rest: string } {
  try {
    const u = new URL(url.startsWith("www.") ? `https://${url}` : url);
    const rest = `${u.pathname === "/" ? "" : u.pathname}${u.search}${u.hash}`;
    let decoded = rest;
    try {
      decoded = decodeURI(rest);
    } catch {
      // Invalid %-sequence → show it raw.
    }
    return { host: u.hostname.replace(/^www\./, ""), rest: decoded };
  } catch {
    return { host: url, rest: "" };
  }
}

function useNow(interval: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(id);
  }, [interval]);
  return now;
}

function relative(time: number, now: number): string {
  const s = Math.max(0, (now - time) / 1000);
  if (s < 60) return t("Now");
  if (s < 3600) return t("{n} min", { n: Math.floor(s / 60) });
  if (s < 86_400) return t("{n} h", { n: Math.floor(s / 3600) });
  return t("{n} d", { n: Math.floor(s / 86_400) });
}
