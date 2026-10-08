import type { Metadata, Viewport } from "next"; // Types for page metadata and viewport config.
import { Heebo } from "next/font/google"; // Self-hosted Google font with proper Hebrew glyphs.
import type { ReactNode } from "react"; // Type for the layout's children.
import "./globals.css"; // Global design tokens and component styles.

// Heebo covers Hebrew and Latin; "swap" shows text immediately in a fallback font while it loads.
const heebo = Heebo({ subsets: ["hebrew", "latin"], display: "swap", variable: "--font-heebo" });

export const metadata: Metadata = {
  title: "בקש״צ", // Browser tab title.
  description: "בקשות בקש״צ: שליחה, אישור ודחייה", // Search/preview description.
};

// Never disable zoom; theme-color tints the mobile browser chrome to match the page.
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1d4ed8" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="he" dir="rtl" className={heebo.variable}>
      <body>
        {/* Skip link: first tab stop, lets keyboard users jump past the header. */}
        <a className="skip" href="#main">
          דילוג לתוכן הראשי
        </a>
        {children}
      </body>
    </html>
  );
}
