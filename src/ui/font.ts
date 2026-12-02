import type { UiFont } from "../settings/store";

/** Font stack for the whole notch UI. */
export function uiFontFamily(font: UiFont): string {
  if (font === "onest") return '"Onest Variable", "Onest", sans-serif';
  if (font === "mono") return '"Cascadia Code", "Cascadia Mono", Consolas, monospace';
  // Inter is bundled with the app; don't let the system UI win by accident.
  return '"Inter Variable", Inter, sans-serif';
}
