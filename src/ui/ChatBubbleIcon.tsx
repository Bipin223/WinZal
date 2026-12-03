import type { IconProps } from "@phosphor-icons/react";

/**
 * Authentic iPhone iMessage-style rounded speech bubble. Solid filled when
 * `weight="fill"` or used in pills; bold crisp outline when inactive in the dock.
 */
export function ChatBubbleIcon({ size = 16, weight, className }: IconProps) {
  if (weight === "fill") {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
        <path d="M12 3.2c5.3 0 9.6 3.7 9.6 8.3 0 4.6-4.3 8.3-9.6 8.3-1.4 0-2.7-.25-3.9-.7-.4-.15-.85-.1-1.2.12-1.15.72-2.65 1.38-4.15 1.48a.45.45 0 0 1-.4-.72c.78-1 1.42-2.25 1.58-3.45.05-.38-.08-.77-.35-1.05A7.6 7.6 0 0 1 2.4 11.5C2.4 6.9 6.7 3.2 12 3.2Z" />
      </svg>
    );
  }
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M12 3.6c5 0 9 3.5 9 7.9s-4 7.9-9 7.9c-1.35 0-2.65-.26-3.8-.72-.35-.14-.75-.1-1.08.1-1.05.64-2.35 1.18-3.62 1.28.7-.92 1.25-2.02 1.4-3.12.05-.34-.08-.68-.32-.93A7.2 7.2 0 0 1 3 11.5C3 7.1 7 3.6 12 3.6Z" />
    </svg>
  );
}
