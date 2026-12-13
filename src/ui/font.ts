import type { UiFont } from "../settings/store";

/** Font stack for the whole notch UI. */
export function uiFontFamily(font: UiFont): string {
  if (font === "onest") return '"Onest Variable", "Onest", sans-serif';
  if (font === "system") return '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';
  if (font === "mono") return '"Cascadia Code", "Cascadia Mono", Consolas, monospace';
  // Both faces are bundled with the app; don't let the system UI win by accident.
  if (font === "inter") return '"Inter Variable", Inter, sans-serif';
  return '"DM Sans Variable", "DM Sans", sans-serif';
}
