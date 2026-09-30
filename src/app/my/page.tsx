import type { Metadata } from "next";
import Link from "next/link";
import { StatusBadge, SyncBadge } from "@/components/Badges";
import { formatDate, formatDateTime, formatWeekday } from "@/lib/dates";
import { getDeps } from "@/lib/deps";
import { listOwnRequests } from "@/lib/requests";
import { requireRequesterUser } from "@/lib/session";

export const metadata: Metadata = { title: "הבקשות שלי" };

export default async function Page() {
  const user = await requireRequesterUser();
  const rows = listOwnRequests(getDeps(), user);
  return (
    <>
      <h1>הבקשות שלי</h1>
      {rows.length === 0 ? (
        <div className="card empty">
          <p>עדיין לא שלחת בקשות.</p>
          <Link className="btn" href="/new">שליחת בקשה חדשה</Link>
        </div>
      ) : (
        <ul className="list">
          {rows.map((r) => (
            <li key={r.id} className="card item">
              <div className="item-head">
                <strong>{r.name}</strong>
                <span className="badges">
                  <StatusBadge status={r.status} />
                  <SyncBadge status={r.sync_status} />
                </span>
              </div>
              <dl className="meta">
                <div><dt>תאריך</dt><dd>{formatDate(r.requested_date)} ({formatWeekday(r.requested_date)})</dd></div>
                <div><dt>נשלחה</dt><dd>{formatDateTime(r.created_at)}</dd></div>
                <div className="wide"><dt>סיבה</dt><dd className="pre">{r.reason}</dd></div>
                {r.decline_reason && <div className="wide"><dt>הסבר מהמנהל</dt><dd className="pre">{r.decline_reason}</dd></div>}
              </dl>
              {r.status === "accepted" && r.sync_status !== "synced" && (
                <p className="hint">הבקשה אושרה. האירוע עדיין לא אושר ביומן.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
