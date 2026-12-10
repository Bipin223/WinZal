import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowsLeftRight, ClipboardText, Copy, File, FileAudio, FileText, FileVideo, FolderOpen, ImageSquare, Table, Trash, Tray, X, type Icon } from "@phosphor-icons/react";
import { fade, springs } from "../../design/motion";
import { createStore } from "../../lib/store";
import { formatBytes } from "../../lib/format";
import { beginDragOut, drop, endDragOut, pasteFiles, takeDropped, takeDroppedText, usePasteFiles } from "../../platform/drop";
import { startDrag } from "../../platform/dragOut";
import { HeaderActions, HeaderButton } from "../../notch/header";
import { MAX_SIZE, requestSize } from "../../notch/size";
import { findTab } from "../../notch/tabs";
import { navigate } from "../../notch/nav";
import { convertRequest } from "../convert/request";
import { copyFiles, filePreview, filePreviewLarge, fileText, openFile, probeFiles, revealFile, type DroppedFile, type FileKind } from "../../platform/services";
import { askAI } from "../ask/handoff";
import { AskAIPill, CardActionCapsule, CardCapsuleButton, CardExpandButton, CopyCheck } from "../../ui/CardActions";
import { ImagePreviewPane, type LoadedImagePreview } from "../../ui/ImagePreview";
import { t } from "../../i18n";

/*
 * Shelf: put files on the notch and later open them with one click,
 * show them in Explorer or paste them elsewhere with Ctrl+V.
 * Only references are stored; the files stay where they are.
 *
 * Files come in via drag and drop or Ctrl+V (screenshots too). Anything dropped on
 * the closed notch lands in the last used file tool.
 */
interface ShelfItem extends DroppedFile {
  addedAt: number;
  /** Present when the item is a dragged-in text snippet (no file on disk). */
  body?: string;
}

const shelf = createStore<ShelfItem[]>([], { persist: "shelf" });
const MAX_ITEMS = 30;
const ROW_H = 146;
const PREVIEW_MAX_H = 250;
/** Gap + controls below the image. */
const PREVIEW_CHROME = 46;

const kindIcon: Record<FileKind, Icon> = { image: ImageSquare, audio: FileAudio, video: FileVideo, document: FileText, table: Table, other: File };

export function ShelfView() {
  const items = shelf.use();
  const { dragging, dropped } = drop.use();
  const [copied, setCopied] = useState<string | null>(null);
  const [nothing, setNothing] = useState(false);
  const [preview, setPreview] = useState<(LoadedImagePreview & { path: string }) | null>(null);
  usePasteFiles(() => flash(setNothing));

  useEffect(() => {
    const paths = takeDropped();
    if (!paths?.length) return;
    void probeFiles(paths).then(({ files }) => {
      const now = Date.now();
      shelf.set((list) => {
        const fresh = files.filter((f) => !list.some((x) => x.path === f.path)).map((f) => ({ ...f, addedAt: now }));
        return [...fresh, ...list].slice(0, MAX_ITEMS);
      });
    });
  }, [dropped]);

  // Text dragged in from another app becomes a text snippet. It is kept in
  // memory only (no file is written) and can be copied back with one click.
  useEffect(() => {
    const text = takeDroppedText();
    if (!text) return;
    const firstLine = text.split(/\r?\n/, 1)[0].trim();
    const now = Date.now();
    shelf.set((list) => {
      if (list.some((x) => x.body === text)) return list;
      const item: ShelfItem = {
        path: `text:${now}`,
        name: firstLine.slice(0, 48) || t("Text snippet"),
        kind: "other",
        ext: "txt",
        size: text.length,
        addedAt: now,
        body: text,
      };
      return [item, ...list].slice(0, MAX_ITEMS);
    });
  }, [drop.use().text]);

  const copyAll = async (paths: string[], key: string) => {
    await copyFiles(paths);
    setCopied(key);
    setTimeout(() => setCopied((c) => (c === key ? null : c)), 1200);
  };

  const convertItems = (paths: string[]) => {
    if (paths.length === 0) return;
    convertRequest.set(paths);
    navigate("convert");
  };

  // The preview grows the closed tab downward; leaving Shelf always resets it.
  useEffect(() => () => requestSize("shelf", null), []);

  const closePreview = () => {
    setPreview(null);
    requestSize("shelf", null);
  };

  const openPreview = async (item: ShelfItem) => {
    const data = await filePreviewLarge(item.path).catch(() => null);
    if (!data || !data.width || !data.height) return;
    const base = findTab("shelf")!.size;
    const h = Math.min(PREVIEW_MAX_H, MAX_SIZE.h - base.h - PREVIEW_CHROME, ((base.w - 32) * data.height) / data.width);
    setPreview({ ...data, path: item.path, w: (h * data.width) / data.height, h });
    requestSize("shelf", { w: base.w, h: base.h + h + PREVIEW_CHROME });
  };

  if (items.length === 0) {
    return (
      <div className="h-full px-4 pt-1 pb-2">
        <motion.div
          className={`flex h-full flex-col items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] border-dashed transition-colors duration-200 ${
            dragging ? "border-label-2 bg-fill-2" : "border-fill-3 bg-fill-1"
          }`}
          animate={{ transform: dragging ? "scale(1.015)" : "scale(1)" }}
          transition={springs.snappy}
        >
          <Tray size={22} weight="bold" className={dragging ? "text-label" : "text-label-3"} />
          <span className="text-body text-label-2">{dragging ? t("Release to drop") : t("Drag files here")}</span>
          <PasteHint nothing={nothing} />
        </motion.div>
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col px-4 pt-1 pb-2">
      <HeaderActions>
        <span className="tabular mr-1 text-caption text-label-3">
          {items.length} {items.length === 1 ? t("file") : t("Files")}
        </span>
        {items.some((i) => i.kind !== "other") && (
          <HeaderButton
            label={t("Convert")}
            onClick={() => convertItems(items.filter((i) => i.kind !== "other").map((i) => i.path))}
          >
            <ArrowsLeftRight size={14} weight="bold" />
          </HeaderButton>
        )}
        <HeaderButton
          label={copied === "all" ? t("Copied") : t("Copy all")}
          onClick={() => void copyAll(items.filter((i) => !i.body).map((i) => i.path), "all")}
        >
          {copied === "all" ? <CopyCheck size={14} /> : <Copy size={14} weight="bold" />}
        </HeaderButton>
        <HeaderButton
          label={t("Clear shelf")}
          onClick={() => {
            closePreview();
            shelf.set([]);
          }}
        >
          <Trash size={14} weight="bold" />
        </HeaderButton>
      </HeaderActions>
      <div className="flex shrink-0 gap-2 overflow-x-auto [scrollbar-width:none]" style={{ height: ROW_H }}>
        <AnimatePresence initial={false} mode="popLayout">
          {items.map((item) => (
            <motion.div
              key={item.path}
              layout
              transition={springs.snappy}
              initial={{ opacity: 0, }}
              animate={{ opacity: 1, }}
              exit={{ opacity: 0, transition: fade }}
              className="group relative h-full w-[160px] shrink-0"
            >
              <Card
                item={item}
                copied={copied === item.path}
                onCopy={() => {
                  if (item.body) {
                    void navigator.clipboard.writeText(item.body).then(() => {
                      setCopied(item.path);
                      setTimeout(() => setCopied((c) => (c === item.path ? null : c)), 1200);
                    });
                  } else {
                    void copyAll([item.path], item.path);
                  }
                }}
                onPreview={() => void openPreview(item)}
                onRemove={() => {
                  if (preview?.path === item.path) closePreview();
                  shelf.set((l) => l.filter((x) => x.path !== item.path));
                }}
                onConvert={() => convertItems([item.path])}
              />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {preview && (
          <ImagePreviewPane
            key="preview"
            preview={preview}
            onCopy={() => void copyAll([preview.path], "preview")}
            onClose={closePreview}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {dragging && (
          <motion.div
            className="pointer-events-none absolute inset-x-4 top-1 bottom-3 flex items-center justify-center rounded-[14px] border-[1.5px] border-dashed border-label-2 bg-label/85 text-body text-notch"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            {t("Release to drop")}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Card({ item, copied, onCopy, onPreview, onRemove, onConvert }: { item: ShelfItem; copied: boolean; onCopy: () => void; onPreview: () => void; onRemove: () => void; onConvert: () => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  const I = kindIcon[item.kind];
  const isText = typeof item.body === "string";
  useEffect(() => {
    if (item.kind === "image") void filePreview(item.path).then(setPreview);
  }, [item.path, item.kind]);

  const ask = async () => {
    if (isText) {
      askAI({ id: `shelf-${item.path}`, kind: "text", title: item.name, detail: t("Text snippet"), text: item.body });
      return;
    }
    if (item.kind === "image") {
      const src = preview ?? (await filePreview(item.path));
      askAI({ id: `shelf-${item.path}`, kind: "image", title: item.name, detail: t("Shelf image"), image: src ?? undefined, path: item.path });
      return;
    }
    let text: string | undefined;
    if (item.kind === "document" || item.kind === "table") {
      try {
        text = await fileText(item.path);
      } catch {
        text = undefined;
      }
    }
    askAI({
      id: `shelf-${item.path}`,
      kind: text ? "text" : "file",
      title: item.name,
      detail: `${item.kind} ? ${formatBytes(item.size, 0)}`,
      text,
      path: item.path,
    });
  };

  return (
    <div
      className="group relative flex size-full flex-col overflow-hidden rounded-[14px] bg-fill-1"
      // Same gesture as the Clipboard tiles: the drag starts on pointer-down.
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // Action controls (Copy/Convert/Reveal/Remove, Preview, Ask AI) sit
        // inside this wrapper; starting a Win32 drag on their pointer-down
        // swallowed the click, so Remove never fired.
        if ((e.target as HTMLElement).closest("[data-card-action]")) return;
        beginDragOut();
        void (async () => {
          if (isText) {
            await navigator.clipboard.writeText(item.body!).catch(() => {});
            await startDrag({ kind: "text", text: item.body! });
          } else {
            await startDrag({ kind: "files", paths: [item.path] });
          }
          endDragOut();
        })();
      }}
    >
      <button
        onClick={() => (isText ? onPreview() : void openFile(item.path))}
        aria-label={isText ? t("Preview text") : t("Open {name}", { name: item.name })}
        title={isText ? item.body!.slice(0, 120) : t("Open {name}", { name: item.name })}
        className="pressable relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
      >
        {preview ? (
          <img src={preview} alt="" draggable={false} className="absolute inset-0 size-full object-cover" />
        ) : isText ? (
          <p className="line-clamp-4 px-2 text-left text-[9px] leading-[11px] text-label-2">{item.body}</p>
        ) : (
          <I size={30} weight="duotone" className="text-label-2" />
        )}
      </button>
      <div className="px-2 pt-1.5 pb-2 transition-opacity duration-150 group-hover:opacity-0">
        <p className="truncate text-caption font-medium text-label" title={item.name}>{item.name}</p>
        <span className="tabular text-caption text-label-3">{isText ? t("{n} chars", { n: item.size }) : formatBytes(item.size, 0)}</span>
      </div>
      {/* The capsule must be hit-testable whenever it is shown: `pointer-events:
          none` made every button dead, and the card underneath swallowed the
          press. It stays invisible when the pointer is elsewhere, but the
          buttons are always live so a click cannot miss. */}
      <div className="contents" data-card-action onPointerDown={(e) => e.stopPropagation()}>
      <CardActionCapsule className="absolute top-1.5 left-1/2 z-20 -translate-x-1/2 -translate-y-0.5 opacity-0 transition-[opacity,transform] duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:opacity-100">
        <CardCapsuleButton label={copied ? t("Copied") : t("Copy")} icon={Copy} copied={copied} onClick={onCopy} />
        {!isText && item.kind !== "other" && <CardCapsuleButton label={t("Convert")} icon={ArrowsLeftRight} onClick={onConvert} />}
        {!isText && <CardCapsuleButton label={t("Show in Explorer")} icon={FolderOpen} onClick={() => revealFile(item.path)} />}
        <CardCapsuleButton label={t("Remove")} icon={X} danger onClick={onRemove} />
      </CardActionCapsule>
      {item.kind === "image" && (
        <CardExpandButton
          label={t("Preview")}
          className="absolute top-1/2 left-1/2 z-20 -translate-x-1/2 -translate-y-1/2 scale-90 opacity-0 transition-[opacity,transform] duration-150 group-hover:scale-100 group-hover:opacity-100 group-focus-within:opacity-100"
          onClick={onPreview}
        />
      )}
      <AskAIPill
        className="absolute bottom-1.5 left-1/2 z-20 -translate-x-1/2 translate-y-0.5 opacity-0 transition-[opacity,transform] duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:opacity-100"
        onClick={() => void ask()}
      />
      </div>
    </div>
  );
}

/** Second path besides drag and drop, visible because Ctrl+V isn't discoverable. */
export function PasteHint({ nothing }: { nothing: boolean }) {
  return (
    <button onClick={() => void pasteFiles()} className="pressable flex items-center gap-1 text-caption text-label-3 hover:text-label-2">
      <ClipboardText size={12} weight="bold" />
      {nothing ? t("No files on the clipboard") : t("or Ctrl+V to paste")}
    </button>
  );
}

function flash(set: (v: boolean) => void) {
  set(true);
  setTimeout(() => set(false), 1600);
}
