import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { acceptAction, declineAction, retrySyncAction } from "@/app/actions";
import { StatusBadge, SyncBadge } from "@/components/Badges";
import { NoticeBanner } from "@/components/Notice";
import { SubmitButton } from "@/components/SubmitButton";
import { connectionStatus } from "@/lib/connection";
import { formatDate, formatDateTime, formatWeekday } from "@/lib/dates";
import { getDeps } from "@/lib/deps";
import { SYNC_ERROR_TEXT } from "@/lib/labels";
import { getAdminRequest } from "@/lib/requests";
import { requireAdminUser } from "@/lib/session";
import { LIMITS } from "@/lib/validation";

export const metadata: Metadata = { title: "פרטי בקשה" };

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requireAdminUser();
  const { id } = await params;
  const sp = await searchParams;
  const deps = getDeps();
  const r = getAdminRequest(deps, admin, id);
  if (!r) notFound();
  const conn = connectionStatus(deps);
  const n = Array.isArray(sp.n) ? sp.n[0] : sp.n;

  return (
    <>
      <p><Link href="/admin">← חזרה לרשימה</Link></p>
      <h1>{r.name}</h1>
      <NoticeBanner code={n} />
      <section className="card" aria-labelledby="details">
        <h2 id="details" className="sr-only">פרטי הבקשה</h2>
        <div className="badges"><StatusBadge status={r.status} /><SyncBadge status={r.sync_status} /></div>
        <dl className="meta">
          <div><dt>תאריך מבוקש</dt><dd>{formatDate(r.requested_date)} ({formatWeekday(r.requested_date)})</dd></div>
          <div><dt>נשלחה</dt><dd>{formatDateTime(r.created_at)}</dd></div>
          <div><dt>נשלחה על ידי</dt><dd dir="ltr" className="ltr-right">{r.requester_email}</dd></div>
          <div className="wide"><dt>סיבה</dt><dd className="pre">{r.reason}</dd></div>
          {r.status !== "pending" && (
            <>
              <div><dt>טופלה על ידי</dt><dd dir="ltr" className="ltr-right">{r.reviewer_email}</dd></div>
              <div><dt>זמן הטיפול</dt><dd>{r.reviewed_at && formatDateTime(r.reviewed_at)}</dd></div>
            </>
          )}
          {r.decline_reason && <div className="wide"><dt>הסבר שנשלח למבקש</dt><dd className="pre">{r.decline_reason}</dd></div>}
        </dl>
      </section>

      {r.status === "accepted" && (
        <section className="card" aria-labelledby="sync">
          <h2 id="sync">סנכרון ליומן Google</h2>
          <p><SyncBadge status={r.sync_status} />{r.calendar_summary && <> · יומן: {r.calendar_summary}</>}</p>
          {r.sync_status === "synced" && <p>האירוע נוסף ליומן.</p>}
          {r.sync_status === "pending" && <p>האירוע עדיין לא אושר ביומן. הסנכרון מתבצע.</p>}
          {r.sync_status === "failed" && (
            <>
              <p className="notice notice-error" role="alert">
                הבקשה אושרה, אך האירוע <strong>לא</strong> אושר ביומן. {SYNC_ERROR_TEXT[r.sync_error_code ?? ""] ?? ""}
                {r.sync_attempts ? ` (ניסיונות: ${r.sync_attempts})` : ""}
              </p>
              {r.sync_error_code === "auth_revoked" && <p><Link href="/admin/settings">חיבור מחדש של Google</Link></p>}
              <form action={retrySyncAction}>
                <input type="hidden" name="id" value={r.id} />
                <SubmitButton pendingText="מנסה…">ניסיון חוזר לסנכרון</SubmitButton>
              </form>
              <p className="hint">הניסיון בטוח: אם האירוע כבר נוצר ביומן הוא יזוהה ולא ייווצר פעמיים.</p>
            </>
          )}
        </section>
      )}

      {r.status === "pending" && (
        <section className="card" aria-labelledby="review">
          <h2 id="review">טיפול בבקשה</h2>
          {conn.state !== "ready" && (
            <p className="notice notice-warning" role="status">
              לא ניתן לאשר כרגע: {conn.state === "no_calendar" ? "לא נבחר יומן יעד" : conn.state === "needs_reconnect" ? "יש לחבר מחדש את Google" : "Google Calendar אינו מחובר"}. <Link href="/admin/settings">להגדרות יומן</Link>. ניתן לדחות את הבקשה.
            </p>
          )}
          {conn.state === "ready" && <p className="hint">האישור יוסיף אירוע של יום שלם ליומן: {conn.calendarSummary}. הסיבה לא תופיע ביומן.</p>}
          <div className="review-grid">
            <form action={acceptAction}>
              <input type="hidden" name="id" value={r.id} />
              <SubmitButton className="btn btn-accept" pendingText="מאשר…">אישור הבקשה</SubmitButton>
            </form>
            <form action={declineAction} className="decline">
              <input type="hidden" name="id" value={r.id} />
              <div className="field">
                <label htmlFor="explanation">הסבר לדחייה (אופציונלי, יוצג למבקש)</label>
                <textarea id="explanation" name="explanation" rows={3} maxLength={LIMITS.declineReason} />
              </div>
              <SubmitButton className="btn btn-decline" pendingText="דוחה…">דחיית הבקשה</SubmitButton>
            </form>
          </div>
        </section>
      )}
    </>
  );
}
