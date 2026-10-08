import type { ReactNode } from "react"; // Type for the SVG paths each icon draws.

// Path data for every icon used in the UI, drawn on a 24x24 grid with a 2px stroke (Lucide-style outline set).
const PATHS = {
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </>
  ), // Calendar body, binding pins and header divider
  check: <path d="M20 6 9 17l-5-5" />, // Tick mark
  alert: (
    <>
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ), // Warning triangle with exclamation mark
  info: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4M12 8h.01" />
    </>
  ), // Circle with the letter i
  x: <path d="M18 6 6 18M6 6l12 12" />, // Cross mark
  logout: (
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5M21 12H9" />
    </>
  ), // Door frame with an arrow leaving it
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </>
  ), // Lens and handle
  trash: <path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 11v5M14 11v5" />, // Bin with lid and slats
  undo: <path d="M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8" />, // Counter-clockwise arrow
  inbox: (
    <>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.1Z" />
    </>
  ), // Tray floor with notch, and tray outline
  shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />, // Shield outline
} satisfies Record<string, ReactNode>; // Keeps the keys typed so a misspelt icon name is a compile error.

export type IconName = keyof typeof PATHS; // The union of valid icon names.

// A decorative icon: hidden from assistive tech because every use sits beside visible text or has its own label.
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon" // Shared class: stops the icon shrinking inside flex rows.
      width={size} // Rendered width in px.
      height={size} // Rendered height in px.
      viewBox="0 0 24 24" // Matches the 24x24 grid the paths are drawn on.
      fill="none" // Outline style, no fill.
      stroke="currentColor" // Inherits the surrounding text colour, so it themes for free.
      strokeWidth={2} // One stroke weight everywhere for consistency.
      strokeLinecap="round" // Soft line ends.
      strokeLinejoin="round" // Soft corners.
      aria-hidden="true" // Decorative: screen readers skip it.
      focusable="false" // Stops old browsers making the SVG a tab stop.
    >
      {PATHS[name]}
    </svg>
  );
}
