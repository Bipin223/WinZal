import { useEffect } from "react";
import { Check, Headphones, Monitor, SpeakerHigh } from "@phosphor-icons/react";
import { BluetoothOnIcon } from "../../ui/glyphs";
import { audioOutputs, type AudioOutput } from "../../platform/services";
import { createStore } from "../../lib/store";
import { closeFlyout } from "../../notch/flyout";
import { t } from "../../i18n";

/** Shared output state: the mixer trigger and the attached flyout agree. */
export const audioOut = createStore<{ list: AudioOutput[]; current: string }>({
  list: [],
  current: "",
});

let loading = false;

export async function loadOutputs() {
  if (loading) return;
  loading = true;
  try {
    const list = await audioOutputs.list();
    audioOut.set({
      list,
      current: list.find((d) => d.isDefault)?.id ?? list[0]?.id ?? "",
    });
  } catch {
    // Keep the last known list if the endpoint disappears for a moment.
  }
  loading = false;
}

export async function chooseOutput(id: string) {
  audioOut.set({ ...audioOut.get(), current: id });
  try {
    await audioOutputs.set(id);
    const list = await audioOutputs.list();
    audioOut.set({ list, current: list.find((d) => d.isDefault)?.id ?? id });
  } catch {
    // The trigger keeps the optimistic choice until the next refresh.
  }
  closeFlyout();
}

function outputIcon(kind: AudioOutput["kind"], size = 14) {
  if (kind === "bluetooth") return <BluetoothOnIcon size={size} />;
  if (kind === "headphones" || kind === "headset") return <Headphones size={size} weight="fill" />;
  if (kind === "display") return <Monitor size={size} weight="fill" />;
  return <SpeakerHigh size={size} weight="fill" />;
}

/** Compact right-side flyout, same shell as Wi-Fi/Bluetooth. */
export function OutputFlyout() {
  const state = audioOut.use();
  useEffect(() => {
    void loadOutputs();
  }, []);
  return (
    <div className="flex max-h-[280px] flex-col">
      <div className="flex items-center gap-2.5 px-3 pt-3 pb-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-fill-1 text-label">
          <SpeakerHigh size={17} weight="fill" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-footnote font-semibold text-label">{t("Output")}</span>
          <span className="block truncate text-caption text-label-3">
            {state.list.find((o) => o.id === state.current)?.label ?? t("Default")}
          </span>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {state.list.map((output) => (
          <button
            key={output.id}
            type="button"
            onClick={() => void chooseOutput(output.id)}
            className={`flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-footnote transition-colors hover:bg-fill-1 ${
              output.id === state.current ? "text-label" : "text-label-2"
            }`}
          >
            <span className="text-label-2">{outputIcon(output.kind)}</span>
            <span className="min-w-0 flex-1 truncate">{output.label}</span>
            {output.id === state.current && <Check size={12} weight="bold" className="shrink-0 text-label" />}
          </button>
        ))}
        {state.list.length === 0 && (
          <div className="px-3 py-4 text-center text-caption text-label-3">{t("No audio outputs")}</div>
        )}
      </div>
    </div>
  );
}
