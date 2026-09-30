import type { Metadata } from "next";
import Link from "next/link";
import { disconnectGoogleAction, retrySyncAction, selectCalendarAction } from "@/app/actions";
import { ConnectButton } from "@/components/ConnectButton";
import { NoticeBanner } from "@/components/Notice";
import { SubmitButton } from "@/components/SubmitButton";
import { connectionStatus, listCalendars } from "@/lib/connection";
import { formatDate } from "@/lib/dates";
import { getDeps } from "@/lib/deps";
import type { CalendarInfo } from "@/lib/google/types";
import { SYNC_ERROR_TEXT } from "@/lib/labels";
import { requireAdminUser } from "@/lib/session";

export const metadata: Metadata = { title: "הגדרות יומן" };

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requireAdminUser();
  const sp = await searchParams;
  const n = Array.isArray(sp.n) ? sp.n[0] : sp.n;
  const deps = getDeps();
  const conn = connectionStatus(deps);

  let calendars: CalendarInfo[] = [];
  let listError = false;
  if (conn.state === "ready" || conn.state === "no_calendar") {
    try {
      calendars = await listCalendars(deps, admin);
    } catch {
      listError = true; // e.g. access revoked; the connection state is updated by the token refresh
    }
  }
  const state = listError ? connectionStatus(deps) : conn;

  const failed = deps.db
    .prepare(
      `SELECT s.request_id, s.last_error_code, s.attempts, s.next_attempt_at, r.name, r.requested_date
       FROM calendar_sync s JOIN requests r ON r.id = s.request_id WHERE s.status = 'failed' ORDER BY s.updated_at DESC LIMIT 50`,
    )
    .all() as { request_id: string; last_error_code: string | null; attempts: number; next_attempt_at: string | null; name: string; requested_date: string }[];
  const pendingSyncs = (deps.db.prepare("SELECT COUNT(*) n FROM calendar_sync WHERE status='pending'").get() as { n: number }).n;

  return (
    <>
      <h1>הגדרות יומן</h1>
      <NoticeBanner code={n} />
      {deps.google.isMock && (
        <div className="notice notice-warning" role="status"><strong>מצב הדגמה לפיתוח בלבד:</strong> החיבור ל-Google מדומה ואינו יוצר אירועים אמיתיים.</div>
      )}

      <section className="card" aria-labelledby="conn">
        <h2 id="conn">חיבור ל-Google</h2>
        {state.state === "disconnected" && (
          <>
            <p><span className="badge badge-declined">לא מחובר</span></p>
            <p>יש לחבר חשבון Google כדי שבקשות שאושרו יתווספו ליומן. הבקשות שלא אושרו עדיין ניתנות לדחייה.</p>
            <ConnectButton>חיבור חשבון Google</ConnectButton>
          </>
        )}
        {state.state === "needs_reconnect" && (
          <>
            <p className="notice notice-error" role="alert">הגישה לחשבון Google בוטלה או פגה. יש לחבר מחדש. עד אז לא ניתן לאשר בקשות חדשות וסנכרונים ממתינים.</p>
            <ConnectButton>חיבור מחדש</ConnectButton>
            <form action={disconnectGoogleAction} className="inline"><SubmitButton className="btn btn-secondary">ניתוק</SubmitButton></form>
          </>
        )}
        {(state.state === "ready" || state.state === "no_calendar") && (
          <>
            <p><span className="badge badge-accepted">מחובר</span> {state.accountEmail && <span dir="ltr">{state.accountEmail}</span>}</p>
            <form action={disconnectGoogleAction}><SubmitButton className="btn btn-secondary">ניתוק חשבון Google</SubmitButton></form>
          </>
        )}
      </section>

      {(state.state === "ready" || state.state === "no_calendar") && (
        <section className="card" aria-labelledby="cal">
          <h2 id="cal">יומן יעד</h2>
          {listError ? (
            <p className="notice notice-error" role="alert">לא ניתן לטעון את רשימת היומנים מ-Google. יש לנסות שוב או לחבר מחדש.</p>
          ) : (
            <form action={selectCalendarAction}>
              <fieldset className="radio-group">
                <legend>יש לבחור יומן שאליו יתווספו בקשות שאושרו (רק יומנים הניתנים לכתיבה)</legend>
                {calendars.map((c) => (
                  <label key={c.id} className="radio">
                    <input type="radio" name="calendarId" value={c.id} defaultChecked={c.id === state.calendarId} required />
                    <span>{c.summary}{c.primary && " (ראשי)"}</span>
                  </label>
                ))}
              </fieldset>
              <SubmitButton pendingText="שומר…">שמירת יומן יעד</SubmitButton>
              <p className="hint">{state.calendarSummary ? <>יומן נוכחי: <strong>{state.calendarSummary}</strong>. </> : <strong>טרם נבחר יומן. </strong>}שינוי היומן משפיע על אישורים חדשים בלבד; בקשות שכבר אושרו נשארות קשורות ליומן שנבחר בעת האישור.</p>
            </form>
          )}
        </section>
      )}

      <section className="card" aria-labelledby="sync">
        <h2 id="sync">סנכרון ליומן</h2>
        <p>{pendingSyncs > 0 ? `${pendingSyncs} בקשות ממתינות לסנכרון.` : "אין סנכרונים ממתינים."} {failed.length > 0 ? `${failed.length} סנכרונים נכשלו.` : ""}</p>
        {failed.length > 0 && (
          <ul className="list">
            {failed.map((f) => (
              <li key={f.request_id} className="item">
                <div className="item-head">
                  <Link href={`/admin/requests/${f.request_id}`}>{f.name} · {formatDate(f.requested_date)}</Link>
                  <form action={retrySyncAction}>
                    <input type="hidden" name="id" value={f.request_id} />
                    <input type="hidden" name="from" value="settings" />
                    <SubmitButton className="btn btn-small" pendingText="מנסה…">ניסיון חוזר</SubmitButton>
                  </form>
                </div>
                <p className="hint">{SYNC_ERROR_TEXT[f.last_error_code ?? ""] ?? "שגיאה לא ידועה."} (ניסיונות: {f.attempts})</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
