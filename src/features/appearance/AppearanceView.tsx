import { useId, type ReactNode } from "react";
import { motion } from "motion/react";
import { ArrowCounterClockwise, Lightning, Plus } from "@phosphor-icons/react";
import { springs } from "../../design/motion";
import { settings, updateSettings, type Settings } from "../../settings/store";
import { Segmented, Slider, Switch } from "../../ui/controls";
import { SelectedDot } from "../../ui/SelectedDot";
import { ColorPickerPanel } from "../../ui/ColorPicker";
import { BatteryMeter } from "../../ui/BatteryMeter";
import { t } from "../../i18n";
import { ClockFace, CompactClock } from "../../notch/ClockFace";
import { ClockStylePicker } from "../../notch/ClockStylePicker";
import { formatTimeParts } from "../../lib/format";
import { useMinute } from "../../lib/useMinute";
import { useSecond } from "../../lib/useSecond";

type Appearance = Settings["appearance"];

export const ACCENTS = ["auto", "#0a84ff", "#30d158", "#ffd60a", "#ff9f0a", "#ff453a", "#bf5af2", "#ffffff"];
export const BUTTON_COLORS = ["default", "#0a84ff", "#bf5af2", "#ff453a", "#ff9f0a", "#ffd60a", "#ffffff"];
const CLOCK_ACCENTS = ["#ff453a", "#ff9f0a", "#ffd60a", "#30d158", "#0a84ff", "#bf5af2", "#ffffff"];
const DEFAULTS: Appearance = {
  accent: "auto",
  buttonColor: "default",
  material: "solid",
  liquidIntensity: 56,
  liquidDynamic: true,
  theme: "dark",
  themeColor: "#141416",
  style: "dynamic",
  islandWidth: 0,
  islandHeight: 30,
  lineWidth: 150,
  lineThickness: 5,
  dragAnimation: true,
  clockWeather: true,
  clockShowWeather: true,
  clockShowDate: true,
  clockShowDay: true,
  clockShowPeriod: true,
  clockShowBattery: true,
  clockAccentFirstDigit: true,
  musicInPill: true,
  clockAccent: "#ff453a",
  clockClosedSize: 15,
  clockClosedWeight: 800,
  clockOpenWeight: 700,
  clockEmphasis: true,
  clockStyle: "classic",
  clockSplitHeight: 62,
  ghostSolid: false,
  lyricsInPill: false,
  lyricsLayout: "inline",
  motion: 100,
  motionStyle: "smooth",
  lyricsTextSize: 12,
  lyricsOffset: 0,
  lyricsTrackOffsets: {},
  lyricsSyncMode: "word",
  lyricsPillMinWidth: 284,
  lyricsPillLength: 640,
  lyricsPillAuto: true,
  lyricsPillHeight: 30,
  lyricsTextWeight: 600,
  uiFont: "dm-sans",
  lyricsVisualizer: true,
  lyricsVisualizerStyle: "bars",
  lyricsGlowStyle: "wave",
  lyricsAnimation: "word",
  lyricsKeepRevealed: false,
  lyricsFillColor: "white",
  gpuAcceleration: false,
  gpuPreference: "auto",
};

export function AppearanceView({ mode = "appearance", extra }: { mode?: "appearance" | "notch"; extra?: ReactNode }) {
  const a = settings.use().appearance;
  const gaming = settings.use().gaming;
  const display = settings.use().display;
  const units = settings.use().units;
  const line = display.idleStyle === "line";
  const now = useMinute();
  const previewSeconds = useSecond(a.clockStyle === "split" || a.clockStyle === "scatter");
  const previewTime = formatTimeParts(now);
  const set = (patch: Partial<Appearance>) => updateSettings({ appearance: { ...a, ...patch } });

  return (
    <div className="flex flex-col gap-1.5 pb-2">
      {mode === "notch" && (
        <>
          <Section label={t("Closed pill")}>
            <Choice
              label={t("Idle Appearance")}
              value={display.idleStyle}
              options={[
                ["notch", t("Notch")],
                ["line", t("Line")],
              ]}
              onChange={(idleStyle) =>
                updateSettings((current) => ({ display: { ...current.display, idleStyle: idleStyle as "notch" | "line" } }))
              }
            />
            <div className="mt-2 mb-2 flex h-20 items-center justify-center rounded-[10px] bg-fill-2">
              {line ? (
                <div
                  className="relative rounded-full bg-black shadow-[0_6px_18px_rgb(0_0_0/0.35)]"
                  style={{ width: a.lineWidth, height: a.lineThickness }}
                >
                  <span
                    aria-hidden
                    className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full"
                    style={{
                      width: 8,
                      height: Math.max(2, a.lineThickness),
                      background: "#ffd60a",
                      boxShadow: "0 0 10px 1px rgb(255 214 10 / 0.55)",
                    }}
                  />
                </div>
              ) : (
                <div
                  className="flex w-fit max-w-full items-center justify-center overflow-hidden rounded-full bg-black px-2 shadow-[0_6px_18px_rgb(0_0_0/0.35)] transition-[width,height] duration-200"
                  style={{ minWidth: 80 + Math.max(0, a.islandWidth), height: a.islandHeight }}
                >
                  {a.clockWeather && (
                    <div
                      className="flex min-w-0 max-w-full items-center gap-1 whitespace-nowrap"
                      style={{ fontWeight: a.clockClosedWeight }}
                    >
                      <span className={`flex min-w-0 ${a.clockStyle === "word" || a.clockStyle === "classic" ? "items-baseline" : "items-center"} gap-1`}>
                        <span className="min-w-0 overflow-hidden tabular leading-none" style={{ fontSize: `${a.clockClosedSize}px`, color: "#fff" }}>
                          <CompactClock
                            style={a.clockStyle}
                            now={now}
                            size={a.clockClosedSize}
                            height={a.islandHeight}
                          />
                        </span>
                        {a.clockShowPeriod && previewTime.period && (
                          <span className="shrink-0 text-white/55 leading-none" style={{ fontSize: Math.max(8, Math.round(a.clockClosedSize * 0.66)) }}>
                            {previewTime.period}
                          </span>
                        )}
                      </span>
                      <span className="flex min-w-0 items-center gap-1 overflow-hidden text-white/55 leading-none">
                        {(a.clockShowDay || a.clockShowDate) && (
                          <span style={{ fontSize: Math.max(8, Math.round(a.clockClosedSize * 0.66)) }}>
                            · {[a.clockShowDay ? "Sun" : null, a.clockShowDate ? "25 Oct" : null].filter(Boolean).join(" · ")}
                          </span>
                        )}
                        {a.clockShowWeather && (
                          <span style={{ fontSize: Math.max(8, Math.round(a.clockClosedSize * 0.8)) }}>
                            · 25°
                          </span>
                        )}
                      </span>
                      {/* Same component and props as the live pill, so the preview
                          always matches it exactly (compact 22x12, dark number). */}
                      {a.clockShowBattery && (
                        <span className="flex shrink-0 items-center gap-[2px]">
                          <BatteryMeter percent={84} size="xs" tone="default" showBolt={false} />
                          <Lightning size={9} weight="fill" className="text-label-2" aria-hidden />
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="grid grid-cols-[3fr_2fr] gap-3">
              <div>
                <div className="flex items-center justify-between text-caption font-medium text-label-2">
                  <span>{line ? t("Length") : t("Extra width")}</span>
                  <span className="tabular text-label-3">{line ? a.lineWidth : Math.max(0, a.islandWidth)} px</span>
                </div>
                <Slider
                  label={line ? t("Length") : t("Extra width")}
                  value={line ? a.lineWidth : Math.max(0, a.islandWidth)}
                  min={line ? 40 : 0}
                  max={line ? 740 : 214}
                  step={1}
                  onChange={(length) => (line ? set({ lineWidth: length }) : set({ islandWidth: length }))}
                />
              </div>
              <div>
                <div className="flex items-center justify-between text-caption font-medium text-label-2">
                  <span>{t("Width")}</span>
                  <span className="tabular text-label-3">{line ? a.lineThickness : a.islandHeight} px</span>
                </div>
                <Slider
                  label={t("Width")}
                  value={line ? a.lineThickness : a.islandHeight}
                  min={line ? 1 : 20}
                  max={line ? 24 : 64}
                  step={1}
                  onChange={(width) => (line ? set({ lineThickness: width }) : set({ islandHeight: width }))}
                />
              </div>
            </div>
            {!line && (
              <>
                <div className="mt-2">
                  <div className="flex items-center justify-between text-caption font-medium text-label-2">
                    <span>{t("Text size")}</span>
                    <span className="tabular text-label-3">{a.clockClosedSize.toFixed(1)} px</span>
                  </div>
                  <Slider
                    label={t("Text size")}
                    value={a.clockClosedSize}
                    min={10}
                    max={24}
                    step={0.5}
                    onChange={(clockClosedSize) => set({ clockClosedSize })}
                  />
                </div>
                <div className="mt-2">
                  <div className="flex items-center justify-between text-caption font-medium text-label-2">
                    <span>{t("Weight")}</span>
                    <span className="tabular text-label-3">{a.clockClosedWeight}</span>
                  </div>
                  <Slider
                    label={t("Weight")}
                    value={a.clockClosedWeight}
                    min={400}
                    max={1000}
                    step={100}
                    onChange={(clockClosedWeight) => set({ clockClosedWeight })}
                  />
                </div>
                <div className="mt-2 flex flex-col gap-1.5">
                  <ToggleRow label={t("Closed clock")} checked={a.clockWeather} onChange={(clockWeather) => set({ clockWeather })} />
                  {a.clockWeather && (
                    <>
                      <div className="flex min-h-6 items-center justify-between gap-3 text-caption">
                        <span className="font-medium text-label-2">{t("Time")}</span>
                        <span className="text-label-3">{t("Always shown")}</span>
                      </div>
                      <ToggleRow label={t("Weather")} checked={a.clockShowWeather} onChange={(clockShowWeather) => set({ clockShowWeather })} />
                      <ToggleRow label={t("Battery")} checked={a.clockShowBattery} onChange={(clockShowBattery) => set({ clockShowBattery })} />
                      <ToggleRow label={t("Date")} checked={a.clockShowDate} onChange={(clockShowDate) => set({ clockShowDate })} />
                      <ToggleRow label={t("Day")} checked={a.clockShowDay} onChange={(clockShowDay) => set({ clockShowDay })} />
                    </>
                  )}
                  <ToggleRow label={t("AM / PM")} checked={a.clockShowPeriod} onChange={(clockShowPeriod) => set({ clockShowPeriod })} />
                </div>
              </>
            )}
          </Section>

          <Section label={t("Style")}>
            <div className="grid grid-cols-2 gap-1.5">
              <StyleCard active={a.style === "dynamic"} label={t("Dynamic Island")} onClick={() => set({ style: "dynamic" })} />
              <StyleCard active={a.style === "windows"} label={t("Windows Island")} floating onClick={() => set({ style: "windows" })} />
            </div>
          </Section>

          <Section label={t("Clock faces")}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="text-caption font-medium text-label-2">{t("Time format")}</span>
              <Segmented
                id="clock-format"
                size="sm"
                value={units.clock}
                onChange={(clock) => updateSettings((p) => ({ units: { ...p.units, clock } }))}
                options={[
                  { value: "24", label: t("24 h") },
                  { value: "12", label: t("12 h") },
                ]}
              />
            </div>
            <div className="mb-2 flex h-20 items-center justify-center rounded-[10px] bg-fill-2 px-2">
              <div className="h-20 w-72 overflow-hidden rounded-[14px] bg-black">
                <ClockFace style={a.clockStyle} now={now} seconds={previewSeconds} scale={0.43} />
              </div>
            </div>
            <div className="mb-2">
              <div className="mb-1 text-caption font-medium text-label-2">{t("Clock style")}</div>
              <ClockStylePicker value={a.clockStyle} onChange={(clockStyle) => set({ clockStyle })} />
            </div>
            <div className="mb-2 mt-3 border-t border-separator pt-2">
              <div className="mb-1.5 text-footnote font-medium text-label-2">{t("Clock accent")}</div>
              <ToggleRow
                label={t("Accent first digit")}
                checked={a.clockAccentFirstDigit}
                onChange={(clockAccentFirstDigit) => set({ clockAccentFirstDigit })}
              />
              <div className="mt-2">
                <div className="mb-1 text-caption font-medium text-label-2">{t("Color")}</div>
                <Swatches value={a.clockAccent} colors={CLOCK_ACCENTS} onChange={(clockAccent) => set({ clockAccent })} />
              </div>
            </div>
            {a.clockStyle === "split" && (
              <div className="mb-2">
                <div className="flex items-center justify-between text-caption font-medium text-label-2">
                  <span>{t("Splitter height")}</span>
                  <span className="tabular text-label-3">{a.clockSplitHeight}%</span>
                </div>
                <Slider
                  label={t("Splitter height")}
                  value={a.clockSplitHeight}
                  min={20}
                  max={100}
                  step={1}
                  onChange={(clockSplitHeight) => set({ clockSplitHeight })}
                />
              </div>
            )}
            <div className="flex items-center justify-between text-caption font-medium text-label-2">
              <span>{t("Weight")}</span>
              <span className="tabular text-label-3">{a.clockOpenWeight}</span>
            </div>
            <Slider
              label={t("Weight")}
              value={a.clockOpenWeight}
              min={400}
              max={1000}
              step={100}
              onChange={(clockOpenWeight) => set({ clockOpenWeight })}
            />
            <div className="mt-2">
              <ToggleRow label={t("Emphasized hour")} checked={a.clockEmphasis} onChange={(clockEmphasis) => set({ clockEmphasis })} />
            </div>
          </Section>
        </>
      )}
      {mode === "appearance" && (
        <>
      <Section label={t("Theme")}>
        <Choice
          label={t("Mode")}
          value={a.theme}
          options={[
            ["dark", t("Dark")],
            ["light", t("Light")],
            ["system", t("System")],
            ["custom", t("Custom")],
          ]}
          onChange={(theme) => set({ theme: theme as Appearance["theme"] })}
        />
      </Section>
      {a.theme === "custom" && (
        <Section label={t("Theme color")}>
          <ColorPickerPanel value={a.themeColor} onChange={(themeColor) => set({ themeColor })} />
        </Section>
      )}
      <Section label={t("Material")}>
        <Choice
          label={t("Surface")}
          value={a.material}
          options={[
            ["solid", t("Solid")],
            ["dark", t("Dark glass")],
            ["glass", t("Glass")],
            ["liquid", t("Liquid glass")],
          ]}
          onChange={(material) => set({ material: material as Appearance["material"] })}
        />
        <div className="mt-2">
          <ToggleRow
            label={t("Transparent in games")}
            checked={gaming.transparent}
            onChange={(transparent) =>
              updateSettings((cur) => ({ gaming: { ...cur.gaming, transparent } }))
            }
          />
        </div>
        <div className="text-caption text-label-3">
          {t("Fades the notch while a game is in the foreground.")}
        </div>
      </Section>
      {a.material === "liquid" && (
        <Section label={t("Liquid glass")}>
          <div className="mb-1 flex items-center justify-between gap-2">
            <span className="text-caption font-medium text-label-2">{t("Glass intensity")}</span>
            <span className="tabular text-caption text-label-3">{a.liquidIntensity}%</span>
          </div>
          <Slider
            label={t("Glass intensity")}
            value={a.liquidIntensity}
            min={0}
            max={100}
            onChange={(liquidIntensity) => set({ liquidIntensity })}
          />
          <div className="mt-1">
            <ToggleRow
              label={t("Dynamic adaptation")}
              checked={a.liquidDynamic}
              onChange={(liquidDynamic) => set({ liquidDynamic })}
            />
          </div>
          <div className="text-caption text-label-3">
            {a.liquidDynamic
              ? t("Adapts the glass and adds contrast when needed.")
              : t("Manual opacity. 0% is fully clear, 100% fully solid.")}
          </div>
        </Section>
      )}
      <Section label={t("Accent")}>
        <Swatches value={a.accent} colors={ACCENTS} onChange={(accent) => set({ accent })} />
      </Section>
      <Section label={t("Button color")}>
        <Swatches value={a.buttonColor} colors={BUTTON_COLORS} onChange={(buttonColor) => set({ buttonColor })} />
      </Section>
      {extra}
      <button
        onClick={() =>
          updateSettings({
            appearance: {
              ...DEFAULTS,
              // Notch size lives on the Notch page; Appearance reset leaves it alone.
              islandWidth: a.islandWidth,
              islandHeight: a.islandHeight,
              lineWidth: a.lineWidth,
              lineThickness: a.lineThickness,
              gpuAcceleration: a.gpuAcceleration,
              gpuPreference: a.gpuPreference,
              // Clock styling lives on the Notch page; Appearance reset leaves it alone.
              clockAccent: a.clockAccent,
              clockClosedSize: a.clockClosedSize,
              clockEmphasis: a.clockEmphasis,
              clockClosedWeight: a.clockClosedWeight,
              clockOpenWeight: a.clockOpenWeight,
              clockWeather: a.clockWeather,
              clockShowWeather: a.clockShowWeather,
              clockShowDate: a.clockShowDate,
              clockShowDay: a.clockShowDay,
              clockShowPeriod: a.clockShowPeriod,
              clockShowBattery: a.clockShowBattery,
              clockAccentFirstDigit: a.clockAccentFirstDigit,
              // Music lives in its own settings page; Appearance reset leaves it alone.
              musicInPill: a.musicInPill,
              lyricsInPill: a.lyricsInPill,
              lyricsLayout: a.lyricsLayout,
              lyricsTextSize: a.lyricsTextSize,
              lyricsOffset: a.lyricsOffset,
              motion: a.motion,
              lyricsPillMinWidth: a.lyricsPillMinWidth,
              lyricsPillAuto: a.lyricsPillAuto,
              lyricsPillHeight: a.lyricsPillHeight,
              lyricsTextWeight: a.lyricsTextWeight,
              lyricsVisualizer: a.lyricsVisualizer,
              lyricsVisualizerStyle: a.lyricsVisualizerStyle,
              lyricsGlowStyle: a.lyricsGlowStyle,
              lyricsAnimation: a.lyricsAnimation,
            },
          })
        }
        className="pressable flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-fill-1 text-caption text-label-2 hover:text-label"
      >
        <ArrowCounterClockwise size={12} weight="bold" />
        {t("Reset")}
      </button>
        </>
      )}
    </div>
  );
}

function StyleCard(props: { active: boolean; label: string; floating?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`min-w-0 rounded-[10px] p-1.5 text-left transition-colors ${
        props.active ? "bg-fill-2 ring-1 ring-label" : "bg-fill-1 hover:bg-fill-2"
      }`}
    >
      <div className="relative mb-1.5 h-12 overflow-hidden rounded-[7px] bg-fill-2">
        {props.floating ? (
          <div className="mx-auto mt-3 flex h-7 w-24 items-center justify-center gap-1 rounded-[13px] bg-black">
            <span className="text-[8px] font-semibold text-white">9:44</span>
            <span className="text-[7px] text-white/60">12°</span>
          </div>
        ) : (
          <div className="mx-auto flex h-7 w-24 items-center justify-center gap-1 rounded-b-[12px] bg-black">
            <span className="text-[8px] font-semibold text-white">9:44</span>
            <span className="text-[7px] text-white/60">12°</span>
          </div>
        )}
      </div>
      <div className="truncate text-caption font-medium text-label">{props.label}</div>
    </button>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="shrink-0 rounded-[12px] bg-fill-1 px-3 py-2">
      <div className="mb-1.5 text-footnote font-medium text-label-2">{label}</div>
      {children}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex min-h-6 items-center justify-between gap-3">
      <span className="min-w-0 truncate text-caption font-medium text-label-2">{label}</span>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export function Swatches({ value, colors, onChange }: { value: string; colors: string[]; onChange: (v: string) => void }) {  const custom = !colors.includes(value) && /^#?[0-9a-f]{6}$/i.test(value);
  return (
    <div className="flex items-center gap-1.5">
      {colors.map((color) => {
        const active = value === color;
        return (
          <motion.button
            key={color}
            type="button"
            aria-label={color}
            onClick={() => onChange(color)}
            whileTap={{ scale: 0.9 }}
            className={`relative size-5 shrink-0 rounded-full ring-2 transition-colors ${
              active ? "ring-label" : "ring-transparent"
            }`}
            style={{
              background:
                color === "auto"
                  ? "conic-gradient(#ff453a, #ffd60a, #30d158, #0a84ff, #bf5af2, #ff453a)"
                  : color === "default"
                    ? "var(--color-green)"
                    : color,
            }}
          >
            {active && <SelectedDot size={5} className="absolute inset-0 m-auto ring-1 ring-white/80" />}
          </motion.button>
        );
      })}
      <label
        title={t("Custom color")}
        className={`relative size-5 shrink-0 cursor-pointer overflow-hidden rounded-full ring-2 transition-colors ${
          custom ? "ring-label" : "ring-transparent"
        }`}
        style={{
          background: custom
            ? value
            : "conic-gradient(#ff453a, #ffd60a, #30d158, #0a84ff, #bf5af2, #ff453a)",
        }}
      >
        <input
          type="color"
          aria-label={t("Custom color")}
          value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff"}
          onChange={(event) => onChange(event.target.value)}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
        <span className="pointer-events-none absolute inset-0 grid place-items-center">
          {custom ? (
            <SelectedDot size={5} className="ring-1 ring-white/80" />
          ) : (
            <Plus size={9} weight="bold" className="text-white [filter:drop-shadow(0_1px_1px_rgb(0_0_0/0.7))]" />
          )}
        </span>
      </label>
    </div>
  );
}

/** Full-width segmented control with a sliding pill; labels stay centred. */
function Choice(props: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <div className="mb-1 truncate text-caption font-medium text-label-3">{props.label}</div>
      <div className="flex rounded-[9px] bg-fill-2 p-[2px]">
        {props.options.map(([value, label]) => {
          const active = props.value === value;
          return (
            <button
              key={value}
              type="button"
              onClick={() => props.onChange(value)}
              className="relative min-w-0 flex-1 rounded-[7px] px-1 py-[4px] text-caption font-medium leading-[13px] transition-colors duration-150"
            >
              {active && (
                <motion.span
                  layoutId={`choice-${id}`}
                  className="absolute inset-0 rounded-[7px] bg-label shadow-[0_1px_2px_rgb(0_0_0/0.25)]"
                  transition={springs.snappy}
                />
              )}
              <span className={`relative block truncate ${active ? "text-on-label" : "text-label-3 hover:text-label-2"}`}>
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
