import Link from "next/link"; // Client-side navigation to the admin page.
import { Icon } from "@/components/Icon"; // Shared SVG icons.
import { RequestForm } from "@/components/RequestForm"; // The public request form.
import { MAX_DAYS_AHEAD, addDays, today } from "@/lib/dates"; // Date window helpers.

export const dynamic = "force-dynamic"; // min/max date must reflect today, not build time

export default function Home() {
  const min = today(); // Earliest selectable date.
  return (
    <main id="main" className="page narrow">
      <header className="top">
        {/* Brand mark gives the page an identity and anchors the title. */}
        <div className="brand">
          <span className="brand-mark">
            <Icon name="calendar" size={22} />
          </span>
          <h1>בקשת בקש״צ</h1>
        </div>
        <Link href="/admin" className="muted-link">
          כניסת מנהל
        </Link>
      </header>
      <p className="lead">מלאו את הפרטים והבקשה תגיע לאישור. זה לוקח פחות מדקה.</p>
      <section className="card" aria-label="טופס בקשה">
        <RequestForm min={min} max={addDays(min, MAX_DAYS_AHEAD)} />
      </section>
    </main>
  );
}
