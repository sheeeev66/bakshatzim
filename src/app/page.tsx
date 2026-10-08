import Link from "next/link"; // Client-side navigation to the admin page.
import { Icon } from "@/components/Icon"; // Shared SVG icons.
import { RequestForm } from "@/components/RequestForm"; // The public request form.
import { MAX_DAYS_AHEAD, addDays, today } from "@/lib/dates"; // Date window helpers.

export const dynamic = "force-dynamic"; // min/max date must reflect today, not build time

export default function Home() {
  const min = today(); // Earliest selectable date.
  return (
    <main id="main" className="page narrow">
      <header className="bar">
        {/* Wordmark: round yellow badge + name. */}
        <span className="logo">
          <span className="logo-mark">
            <Icon name="calendar" size={20} />
          </span>
          בקש״צ
        </span>
        <Link href="/admin" className="pill-link">
          <Icon name="shield" size={16} />
          כניסת מנהל
        </Link>
      </header>

      {/* Visually hidden page title, kept so screen readers and the heading outline still have an h1. */}
      <h1 className="sr-only">בקשת בקש״צ</h1>
      <section className="panel" aria-label="טופס בקשה">
        <RequestForm min={min} max={addDays(min, MAX_DAYS_AHEAD)} />
      </section>
    </main>
  );
}
