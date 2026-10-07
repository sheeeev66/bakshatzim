import Link from "next/link";
import { RequestForm } from "@/components/RequestForm";
import { MAX_DAYS_AHEAD, addDays, today } from "@/lib/dates";

export const dynamic = "force-dynamic"; // min/max date must reflect today, not build time

export default function Home() {
  const min = today();
  return (
    <main className="page narrow">
      <header className="top">
        <h1>בקשת בקש״צ</h1>
        <Link href="/admin" className="muted-link">
          כניסת מנהל
        </Link>
      </header>
      <p className="lead">מלאו את הפרטים והבקשה תגיע לאישור.</p>
      <section className="card">
        <RequestForm min={min} max={addDays(min, MAX_DAYS_AHEAD)} />
      </section>
    </main>
  );
}
