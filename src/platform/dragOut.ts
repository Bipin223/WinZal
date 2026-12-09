// Native drag-out for WinZal tiles (Clipboard + Shelf).
//
// HTML5 `dragstart` inside WebView2 cannot hand a file to another process: the
// target only ever shows the "no drop" cursor. `drag_begin` runs a real OLE
// DoDragDrop on the main thread (CF_HDROP for files, CF_UNICODETEXT for text),
// which is the same drag Explorer produces, so Discord accepts it.
//
// The drag has to start on pointer-down, before the webview gives up on it. That
// means this call must include the pointer event it belongs to: the native loop
// takes the mouse from there and the button release that ends it comes from the
// OS, not from a second page event.
import { invoke } from "@tauri-apps/api/core";
import { isNative } from "./native";

export type DragPayload =
  /** Files already on disk; a clipboard image is written to a PNG first. */
  | { kind: "files"; paths: string[] }
  /** Text or a link, handed over as CF_UNICODETEXT. */
  | { kind: "text"; text: string };

const toItem = (payload: DragPayload) =>
  payload.kind === "files" ? { Files: payload.paths } : { Data: { data: payload.text } };

/**
 * Starts a native drag under the cursor. Resolves `true` once the target has
 * accepted the drop (or the drag ended without a clear answer), `false` when it
 * was cancelled.
 */
export async function startDrag(payload: DragPayload): Promise<boolean> {
  if (!isNative) return false;
  try {
    await invoke("drag_begin", { item: toItem(payload) });
  } catch {
    return false;
  }
  try {
    return await invoke<boolean>("drag_result");
  } catch {
    return false;
  }
}
