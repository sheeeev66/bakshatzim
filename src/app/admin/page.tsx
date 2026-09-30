import type { Metadata } from "next";
import Link from "next/link";
import { StatusBadge, SyncBadge } from "@/components/Badges";
import { NoticeBanner } from "@/components/Notice";
import { connectionStatus } from "@/lib/connection";
import { formatDate, formatDateTime } from "@/lib/dates";
import { getDeps } from "@/lib/deps";
import { listAdminRequests, PAGE_SIZE, type RequestStatus } from "@/lib/requests";
import { requireAdminUser } from "@/lib/session";

export const metadata: Metadata = { title: "ניהול בקשות" };

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const TABS: { key: RequestStatus | "all"; label: string }[] = [
  { key: "pending", label: "ממתינות" },
  { key: "accepted", label: "אושרו" },
  { key: "declined", label: "נדחו" },
  { key: "all", label: "הכל" },
];

export default async function Page({ searchParams }: { searchParams: SP }) {
  const admin = await requireAdminUser();
  const sp = await searchParams;
  const deps = getDeps();
  const status = (TABS.find((t) => t.key === one(sp.status))?.key ?? "pending") as RequestStatus | "all";
  const q = one(sp.q), from = one(sp.from), to = one(sp.to);
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const { rows, total, counts } = listAdminRequests(deps, admin, { status, q, from, to, page });
  const conn = connectionStatus(deps);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const href = (over: Record<string, string>) => {
    const p = new URLSearchParams({ status, ...(q && { q }), ...(from && { from }), ...(to && { to }), ...over });
    return `/admin?${p}`;
  };

  return (
    <>
      <h1>ניהול בקשות</h1>
      <NoticeBanner code={one(sp.n)} />
      {conn.state !== "ready" && (
        <div className="notice notice-warning" role="status">
          {conn.state === "needs_reconnect"
            ? "הגישה ל-Google בוטלה או פגה. יש לחבר מחדש כדי לאשר בקשות."
            : conn.state === "no_calendar"
              ? "לא נבחר יומן יעד. יש לבחור יומן כדי לאשר בקשות."
              : "Google Calendar אינו מחובר. ניתן לדחות בקשות, אך לא לאשר אותן."}{" "}
          <Link href="/admin/settings">להגדרות יומן</Link>
        </div>
      )}
      <nav aria-label="סינון לפי סטטוס" className="tabs">
        {TABS.map((t) => {
          const n = t.key === "all" ? counts.pending + counts.accepted + counts.declined : counts[t.key];
          return (
            <Link key={t.key} href={href({ status: t.key, page: "1" })} aria-current={t.key === status ? "page" : undefined}>
              {t.label} <span className="count">{n}</span>
            </Link>
          );
        })}
      </nav>
      <form method="get" className="card filters" role="search">
        <input type="hidden" name="status" value={status} />
        <div className="field"><label htmlFor="q">חיפוש לפי שם</label><input id="q" name="q" defaultValue={q} maxLength={100} /></div>
        <div className="field"><label htmlFor="from">מתאריך</label><input id="from" name="from" type="date" defaultValue={from} /></div>
        <div className="field"><label htmlFor="to">עד תאריך</label><input id="to" name="to" type="date" defaultValue={to} /></div>
        <div className="actions"><button className="btn" type="submit">סינון</button><Link className="btn btn-secondary" href={`/admin?status=${status}`}>ניקוי</Link></div>
      </form>

      {rows.length === 0 ? (
        <div className="card empty"><p>לא נמצאו בקשות.</p></div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <caption className="sr-only">רשימת בקשות</caption>
            <thead><tr><th scope="col">שם</th><th scope="col">תאריך מבוקש</th><th scope="col">סיבה</th><th scope="col">נשלחה</th><th scope="col">סטטוס</th><th scope="col"><span className="sr-only">פעולות</span></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.status === "pending" ? "row-pending" : undefined}>
                  <th scope="row" data-label="שם">{r.name}</th>
                  <td data-label="תאריך מבוקש">{formatDate(r.requested_date)}</td>
                  <td data-label="סיבה" className="reason-cell">{r.reason}</td>
                  <td data-label="נשלחה">{formatDateTime(r.created_at)}</td>
                  <td data-label="סטטוס"><span className="badges"><StatusBadge status={r.status} /><SyncBadge status={r.sync_status} /></span></td>
                  <td><Link className="btn btn-small" href={`/admin/requests/${r.id}`} aria-label={`פרטים וטיפול: ${r.name}`}>{r.status === "pending" ? "טיפול" : "פרטים"}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav className="pager" aria-label="עימוד">
          {page > 1 && <Link href={href({ page: String(page - 1) })}>הקודם</Link>}
          <span>עמוד {page} מתוך {pages}</span>
          {page < pages && <Link href={href({ page: String(page + 1) })}>הבא</Link>}
        </nav>
      )}
    </>
  );
}
