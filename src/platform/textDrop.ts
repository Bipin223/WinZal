// A focused text field accepts text drops directly: drag a selection from
// Notepad/Chrome onto the notch and it lands at the caret instead of the Shelf.
import { useEffect } from "react";
import { drop, takeDroppedText } from "./drop";

function activeTextTarget(): HTMLInputElement | HTMLTextAreaElement | HTMLElement | null {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement) {
    const type = (el.getAttribute("type") || "text").toLowerCase();
    // Only fields that carry free text, never number/checkbox/range etc.
    return /^(text|search|url|email|tel|password)$/.test(type) ? el : null;
  }
  if (el instanceof HTMLTextAreaElement) return el;
  if (el instanceof HTMLElement && el.isContentEditable) return el;
  return null;
}

/** Insert `text` at the caret of `target`, keeping React's onChange in sync. */
function insertText(target: HTMLInputElement | HTMLTextAreaElement | HTMLElement, text: string) {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    const next = target.value.slice(0, start) + text + target.value.slice(end);
    // React tracks the value through the prototype's own setter. Use the one
    // that belongs to this element's class: swapping an input setter onto a
    // textarea throws "Illegal invocation".
    const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(target, next);
    else target.value = next;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    const caret = start + text.length;
    target.setSelectionRange(caret, caret);
    return;
  }
  // contentEditable: let the browser insert so undo keeps working.
  target.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(target);
  range.collapse(false);
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.execCommand("insertText", false, text);
}

export function useTextDropTarget() {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onDrop = (e: DragEvent) => {
      // Only plain text, and only when a text field is focused.
      const types = e.dataTransfer ? [...e.dataTransfer.types] : [];
      if (!types.includes("text/plain") || types.includes("Files")) return;
      const target = activeTextTarget();
      if (!target) return; // no field focused: the Shelf keeps it instead
      const text = e.dataTransfer?.getData("text/plain") ?? "";
      if (!text) return;
      e.preventDefault();
      e.stopPropagation();
      insertText(target, text);
      // Consume it so the Shelf does not add a duplicate item.
      drop.set({ dragging: false, dropped: null, text: null });
    };
    // Capture phase: run before the generic drop handler in drop.ts.
    window.addEventListener("drop", onDrop, true);
    return () => window.removeEventListener("drop", onDrop, true);
  }, []);
  return takeDroppedText;
}
