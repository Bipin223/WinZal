import { motion } from "motion/react";
import type { IconWeight } from "@phosphor-icons/react";

type Props = { size?: number; weight?: IconWeight; className?: string };

// Two bold concentric arcs centred on the dot (12, 18.8), matching WinZal's signature Wi-Fi icon.
const WIFI_ARCS = [
  "M3.3 11.7A11.4 11.4 0 0 1 20.7 11.7",
  "M7.1 14.9A6.4 6.4 0 0 1 16.9 14.9",
];

/** Two bold concentric arcs + solid dot. Pass `signal` (0–100) to dim arcs by strength. */
export function WifiOnIcon({ size = 22, className, signal }: Props & { signal?: number }) {
  const outer = signal === undefined || signal >= 65 ? 1 : 0.22;
  const inner = signal === undefined || signal >= 35 ? 1 : 0.22;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="round"
      className={className}
    >
      <path d={WIFI_ARCS[0]} opacity={outer} />
      <path d={WIFI_ARCS[1]} opacity={inner} />
      <circle cx="12" cy="18.8" r="1.95" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Matching bold two-arc Wi-Fi icon with a crisp slash for the off state. */
export function WifiOffIcon({ size = 22, className }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="round"
      className={className}
    >
      <g opacity={0.35}>
        {WIFI_ARCS.map((d, i) => (
          <path key={i} d={d} />
        ))}
        <circle cx="12" cy="18.8" r="1.95" fill="currentColor" stroke="none" />
      </g>
      <path d="M4 4.5L20 20.5" strokeWidth={2.7} />
    </svg>
  );
}

/** Bold solid SF-style padlock for secured Wi-Fi rows. */
export function SolidLockIcon({ size = 10, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M7.5 10V7.5a4.5 4.5 0 0 1 9 0V10h1.1A2.4 2.4 0 0 1 20 12.4v7.2A2.4 2.4 0 0 1 17.6 22H6.4A2.4 2.4 0 0 1 4 19.6v-7.2A2.4 2.4 0 0 1 6.4 10h1.1Zm2.3 0h4.4V7.5a2.2 2.2 0 1 0-4.4 0V10Z" />
    </svg>
  );
}

const BT_RUNE = [
  "M12 2.5V21.5",
  "M12 2.5 19 7.5 5 16.5",
  "M12 21.5 19 16.5 5 7.5",
];

/** Bold Bluetooth rune, black/white only. */
export function BluetoothOnIcon({ size = 22, className }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {BT_RUNE.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

/** The idle media disc: outer ring, center dot and two grooves. */
export function IdleRecordIcon({ size = 24, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
      <circle cx="12" cy="12" r="9.1" stroke="currentColor" strokeWidth={1.9} />
      <circle cx="12" cy="12" r="2.15" fill="currentColor" />
      <path
        d="M8.5 8.2a5.4 5.4 0 0 0 0 7.6M15.5 8.2a5.4 5.4 0 0 1 0 7.6"
        stroke="currentColor"
        strokeWidth={2.1}
        strokeLinecap="round"
      />
    </svg>
  );
}

/** iPhone-style battery: pure black/white, fill level tells the power mode. */
export function BatteryIcon({
  size = 17,
  className,
  level = 0.82,
  variant = "outline",
}: Props & { level?: number; variant?: "outline" | "capsule" }) {
  const filled = Math.max(0, Math.min(1, level));

  if (variant === "capsule") {
    return (
      <svg
        width={size}
        height={(size * 14) / 26}
        viewBox="0 0 26 14"
        fill="none"
        className={className}
      >
        <rect x="1" y="2.2" width="21.9" height="9.6" rx="4.8" fill="currentColor" opacity={0.2} />
        <motion.rect
          x="1"
          y="2.2"
          height="9.6"
          rx="4.8"
          fill="currentColor"
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 21.9 * filled, opacity: 1 }}
          transition={{ type: "spring", stiffness: 320, damping: 28 }}
        />
        <rect x="23.4" y="5" width="1.6" height="4" rx="0.8" fill="currentColor" opacity={0.55} />
      </svg>
    );
  }

  const inner = 13.4 * filled;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" className={className}>
      <rect x="2.4" y="7.2" width="16.8" height="9.6" rx="2.7" stroke="currentColor" strokeWidth={2.4} />
      <rect x="19.6" y="10.1" width="2" height="3.8" rx="0.9" fill="currentColor" />
      <motion.rect
        x="4.1"
        y="8.9"
        height="6.2"
        rx="1.4"
        fill="currentColor"
        initial={{ width: 0, opacity: 0 }}
        animate={{ width: inner, opacity: 1 }}
        transition={{ type: "spring", stiffness: 320, damping: 28 }}
      />
    </svg>
  );
}

/* ── Bold SF-style Vault row action glyphs ──────────────────────────────── */

/** Solid person + autofill arrow for Insert Username. */
export function VaultInsertUserIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <circle cx="9.2" cy="7.5" r="3.6" />
      <path d="M2.5 19.2c0-3.2 3-5.2 6.7-5.2 1.7 0 3.2.4 4.3 1.2l-1.3 1.3a3 3 0 0 0-.7 2.7H2.5Z" />
      <path d="M17.5 11.2a1.1 1.1 0 0 1 1.6 0l3.1 3.1a1.1 1.1 0 0 1 0 1.6l-3.1 3.1a1.1 1.1 0 1 1-1.6-1.6l1.2-1.2H14a1.15 1.15 0 1 1 0-2.3h4.7l-1.2-1.1a1.1 1.1 0 0 1 0-1.6Z" />
    </svg>
  );
}

/** Solid rounded person silhouette for Copy Username. */
export function VaultUserIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <circle cx="12" cy="7.8" r="4.1" />
      <path d="M4.2 19.6c0-3.5 3.5-5.8 7.8-5.8s7.8 2.3 7.8 5.8c0 .8-.6 1.4-1.4 1.4H5.6c-.8 0-1.4-.6-1.4-1.4Z" />
    </svg>
  );
}

/** Solid SF eye with crisp iris cutout for Reveal Password. */
export function VaultEyeIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 5.2C6.4 5.2 2.2 10 1.4 11.2a1.4 1.4 0 0 0 0 1.6C2.2 14 6.4 18.8 12 18.8s9.8-4.8 10.6-6a1.4 1.4 0 0 0 0-1.6C21.8 10 17.6 5.2 12 5.2Zm0 10.1a3.3 3.3 0 1 0 0-6.6 3.3 3.3 0 0 0 0 6.6Z"
      />
      <circle cx="12" cy="12" r="1.6" />
    </svg>
  );
}

/** Solid SF slashed eye for Hide Password. */
export function VaultEyeSlashIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M3.3 2.2a1.15 1.15 0 0 1 1.6 0l16.9 16.9a1.15 1.15 0 1 1-1.6 1.6l-2.6-2.6A11.3 11.3 0 0 1 12 18.8c-5.6 0-9.8-4.8-10.6-6a1.4 1.4 0 0 1 0-1.6 15.8 15.8 0 0 1 4.1-4.1L3.3 3.8a1.15 1.15 0 0 1 0-1.6Zm5.9 9.1a2.8 2.8 0 0 0 3.5 3.5l-3.5-3.5Z" />
      <path d="M12 5.2c5.6 0 9.8 4.8 10.6 6 .3.5.3 1.1 0 1.6a16 16 0 0 1-2.5 2.8l-4.9-4.9A3.3 3.3 0 0 0 12 8.7c-.4 0-.8.1-1.2.2L8.4 6.5A10.7 10.7 0 0 1 12 5.2Z" />
    </svg>
  );
}

/** Solid angled pencil capsule for Edit. */
export function VaultEditIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M16.9 2.9a2.8 2.8 0 0 1 4 4l-1.4 1.4-4-4 1.4-1.4ZM14.1 5.7l4 4L8.6 19.2c-.3.3-.7.5-1.1.6l-3.6.9a.9.9 0 0 1-1.1-1.1l.9-3.6c.1-.4.3-.8.6-1.1l9.8-9.2Z" />
    </svg>
  );
}

/** Solid SF trash can for Delete. */
export function VaultTrashIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M9.2 2.6a1.6 1.6 0 0 0-1.6 1.6v.4H4.4a1.15 1.15 0 0 0 0 2.3h15.2a1.15 1.15 0 0 0 0-2.3h-3.2v-.4a1.6 1.6 0 0 0-1.6-1.6H9.2Zm-3.6 5.7.7 11.1a2.1 2.1 0 0 0 2.1 2h7.2a2.1 2.1 0 0 0 2.1-2l.7-11.1H5.6Zm4 2.5a.95.95 0 0 1 1.9 0v7.6a.95.95 0 0 1-1.9 0v-7.6Zm3.3 0a.95.95 0 0 1 1.9 0v7.6a.95.95 0 0 1-1.9 0v-7.6Z" />
    </svg>
  );
}

/** Solid chunky Apple Passwords-style key for Copy Password. */
export function VaultKeyIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M15.2 3.2a5.6 5.6 0 0 0-5.1 7.9L3.5 17.7c-.4.4-.6.9-.6 1.5v1.1c0 .7.6 1.3 1.3 1.3h2.3c.7 0 1.3-.6 1.3-1.3v-1.1h1.5c.7 0 1.3-.6 1.3-1.3v-1.4h1.3l1.4-1.4a5.6 5.6 0 1 0 1.9-10.9Zm1.3 5.5a1.6 1.6 0 1 1 0-3.2 1.6 1.6 0 0 1 0 3.2Z"
      />
    </svg>
  );
}

/** Solid key + autofill arrow for Insert Password. */
export function VaultInsertPassIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M8.4 4.5a5.2 5.2 0 0 0-1.1 10.3l-.5.5H4.2a1.2 1.2 0 0 0-1.2 1.2v2.1c0 .7.5 1.2 1.2 1.2h2.2c.7 0 1.2-.5 1.2-1.2v-1h1.3l2.6-2.6a5.2 5.2 0 0 0-3.1-10.5Zm.2 4.8a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"
      />
      <path d="M17.5 11.4a1.1 1.1 0 0 1 1.6 0l2.9 2.9a1.1 1.1 0 0 1 0 1.6l-2.9 2.9a1.1 1.1 0 0 1-1.6-1.6l1-1h-4.1a1.15 1.15 0 1 1 0-2.3h4.1l-1-1a1.1 1.1 0 0 1 0-1.5Z" />
    </svg>
  );
}

/* ── Bold SF-style Recording toolbar glyphs ─────────────────────────────── */

/** Solid iOS camera with lens cutout for Full Screen Capture. */
export function RecCameraIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M8.7 4.2c.4-.5 1-.7 1.6-.7h3.4c.6 0 1.2.2 1.6.7L16.6 6h2.2A3.2 3.2 0 0 1 22 9.2v8.3a3.2 3.2 0 0 1-3.2 3.2H5.2A3.2 3.2 0 0 1 2 17.5V9.2A3.2 3.2 0 0 1 5.2 6h2.2l1.3-1.8ZM12 17.2a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z"
      />
      <circle cx="12" cy="13.2" r="2" />
    </svg>
  );
}

/** Bold rounded SF viewfinder corners + subtle crosshair for Capture Area. */
export function RecAreaIcon({ size = 14, className }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M3.5 8.5V6A2.5 2.5 0 0 1 6 3.5h2.5" />
      <path d="M15.5 3.5H18A2.5 2.5 0 0 1 20.5 6v2.5" />
      <path d="M20.5 15.5V18a2.5 2.5 0 0 1-2.5 2.5h-2.5" />
      <path d="M8.5 20.5H6A2.5 2.5 0 0 1 3.5 18v-2.5" />
      <path d="M12 9.2v5.6M9.2 12h5.6" strokeWidth={2.2} opacity={0.72} />
    </svg>
  );
}

/** Solid studio microphone capsule + bold U-cradle for OBS Audio. */
export function RecMicIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <rect x="8.2" y="2.4" width="7.6" height="12.2" rx="3.8" />
      <path d="M5.2 11a1.25 1.25 0 0 1 2.5 0 4.3 4.3 0 1 0 8.6 0 1.25 1.25 0 1 1 2.5 0 6.8 6.8 0 0 1-5.55 6.68V20h2.45a1.2 1.2 0 1 1 0 2.4h-7.4a1.2 1.2 0 1 1 0-2.4h2.45v-2.32A6.8 6.8 0 0 1 5.2 11Z" />
    </svg>
  );
}

/** Solid SF folder for Open Recordings Folder. */
export function RecFolderIcon({ size = 13, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M2.5 6.8A2.8 2.8 0 0 1 5.3 4h4.2c.8 0 1.5.3 2 .9l1.3 1.4h5.9a2.8 2.8 0 0 1 2.8 2.8v8.1a2.8 2.8 0 0 1-2.8 2.8H5.3a2.8 2.8 0 0 1-2.8-2.8V6.8Z" />
    </svg>
  );
}

/** Thick rounded iOS checkmark for Done. */
export function RecCheckIcon({ size = 14, className }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M4.5 12.8 9.6 17.8 19.6 6.8" />
    </svg>
  );
}

/* ── Bold SF-style Vault dock logo ─────────────────────────────────────── */

/** Shield-keyhole Vault dock icon: bold outline when inactive, solid silhouette when active. */
export function VaultDockIcon({ size = 16, weight = "bold", className }: Props) {
  if (weight === "fill") {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M12 2.2 4.2 5.4c-.5.2-.8.7-.8 1.3v5.1c0 5.5 3.6 9.6 8.2 11 .3.1.5.1.8 0 4.6-1.4 8.2-5.5 8.2-11V6.7c0-.6-.3-1.1-.8-1.3L12 2.2Zm0 6.2a2.2 2.2 0 0 0-1.1 4.1v2.6a1.1 1.1 0 1 0 2.2 0v-2.6A2.2 2.2 0 0 0 12 8.4Z"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M12 2.8 4.6 5.8v5.8c0 5 3.2 8.7 7.4 10 4.2-1.3 7.4-5 7.4-10V5.8L12 2.8Z" />
      <circle cx="12" cy="11.2" r="1.7" fill="currentColor" stroke="none" />
      <path d="M12 12.8v2.7" />
    </svg>
  );
}

/* ── Chunky rounded Apple Music-style media transport glyphs ────────────── */

export function MediaPrevIcon({ size = 20, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M11.6 6.7c0-1.1-1.2-1.8-2.2-1.2L2.1 10.7c-.8.6-.8 2 0 2.6l7.3 5.2c1 .6 2.2-.1 2.2-1.2v-3.7l6.9 4.9c1 .6 2.2-.1 2.2-1.2V6.7c0-1.1-1.2-1.8-2.2-1.2l-6.9 4.9V6.7Z" />
    </svg>
  );
}

export function MediaNextIcon({ size = 20, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12.4 6.7c0-1.1 1.2-1.8 2.2-1.2l7.3 5.2c.8.6.8 2 0 2.6l-7.3 5.2c-1 .6-2.2-.1-2.2-1.2v-3.7l-6.9 4.9c-1 .6-2.2-.1-2.2-1.2V6.7c0-1.1 1.2-1.8 2.2-1.2l6.9 4.9V6.7Z" />
    </svg>
  );
}

export function MediaPlayIcon({ size = 26, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M6.6 5.4c0-1.4 1.5-2.3 2.7-1.6l10.6 6.6c1.1.7 1.1 2.5 0 3.2L9.3 20.2c-1.2.7-2.7-.2-2.7-1.6V5.4Z" />
    </svg>
  );
}

export function MediaPauseIcon({ size = 26, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
      <rect x="5.2" y="4" width="5.2" height="16" rx="2.2" />
      <rect x="13.6" y="4" width="5.2" height="16" rx="2.2" />
    </svg>
  );
}

/** Plump iPhone Focus-style crescent moon glyph. */
export function FocusMoonIcon({ size = 14, className }: Props) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M21.1 14.3a.85.85 0 0 1 .95 1.15A10.1 10.1 0 1 1 9.1 2.05a.85.85 0 0 1 1.05 1.04 6.65 6.65 0 0 0 10.95 11.21Z" />
    </svg>
  );
}

/** Crisp SF-style clockwise refresh icon with clean arc-to-arrowhead separation at 12-14 px. */
export function RefreshIcon({ size = 14, className }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M20.2 12.6a8.2 8.2 0 1 1-2.2-6.2" />
      <path d="M19.5 3.4v4.4h-4.4" />
    </svg>
  );
}
