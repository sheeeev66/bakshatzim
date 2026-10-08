import Link from "next/link";
import { addEvent, decide, deleteMany, logout, undo } from "@/app/actions";
import { BulkBar } from "@/components/BulkBar";
import { SubmitButton } from "@/components/SubmitButton";
import { formatDate, today } from "@/lib/dates";
import { accessToken, conflictCounts } from "@/lib/google";
import {
  LIST_LIMIT,
  STATUSES,
  acceptedDates,
  countByStatus,
  listRequests,
  type Req,
  type Status,
} from "@/lib/requests";
import { getOwner } from "@/lib/session";

const TAB_LABEL: Record<Status, string> = { pending: "ממתינות", accepted: "אושרו", declined: "נדחו" };
const EMPTY: Record<Status, string> = {
  pending: "אין בקשות ממתינות.",
  accepted: "אין בקשות שאושרו.",
  declined: "אין בקשות שנדחו.",
};

const NOTICES: Record<string, { tone: "ok" | "warn" | "err"; text: string }> = {
  accepted: { tone: "ok", text: "הבקשה אושרה והאירוע נוסף ליומן." },
  accepted_no_event: {
    tone: "warn",
    text: "הבקשה אושרה, אבל הוספת האירוע ליומן נכשלה. אפשר ללחוץ ״הוספה ליומן״ בלשונית ״אושרו״.",
  },
  declined: { tone: "ok", text: "הבקשה נדחתה." },
  event_added: { tone: "ok", text: "האירוע נוסף ליומן." },
  event_failed: { tone: "err", text: "הוספת האירוע ליומן נכשלה. נסו שוב, ואם זה חוזר התחברו מחדש." },
  undone: { tone: "ok", text: "הבקשה הוחזרה להמתנה." },
  undo_failed: { tone: "err", text: "מחיקת האירוע מהיומן נכשלה, ולכן הבקשה נשארה כמות שהיא. נסו שוב." },
  deleted: { tone: "ok", text: "הבקשות שנבחרו נמחקו." },
  none_selected: { tone: "warn", text: "לא נבחרו בקשות." },
  stale: { tone: "warn", text: "הבקשה כבר טופלה או נמחקה. הרשימה רועננה." },
  login_denied: { tone: "err", text: "ההתחברות בוטלה." },
  login_failed: { tone: "err", text: "ההתחברות נכשלה. נסו שוב." },
  not_owner: { tone: "err", text: "החשבון הזה אינו מורשה לנהל בקשות." },
  no_calendar: { tone: "err", text: "לא ניתנה הרשאה ליומן Google. יש לאשר אותה כדי להתחבר." },
};

type Search = Promise<{ [key: string]: string | string[] | undefined }>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function Admin({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const notice = NOTICES[one(params.n)];
  const owner = await getOwner();

  if (!owner) {
    return (
      <main className="page narrow">
        <header className="top">
          <h1>ניהול בקשות</h1>
          <Link href="/" className="muted-link">
            לטופס הבקשה
          </Link>
        </header>
        {notice && (
          <div className={`notice ${notice.tone}`} role="alert">
            {notice.text}
          </div>
        )}
        <section className="card stack">
          <p>יש להתחבר עם חשבון Google של המנהל.</p>
          {/* A plain link, not next/link: this must be a full navigation to the Google redirect. */}
          <a className="btn primary" href="/api/auth/google">
            התחברות עם Google
          </a>
        </section>
      </main>
    );
  }

  const status = (STATUSES as readonly string[]).includes(one(params.status)) ? (one(params.status) as Status) : "pending";
  const search = one(params.q).trim().slice(0, 100);
  const back = `/admin?${new URLSearchParams({ status, ...(search && { q: search }) })}`;

  const [counts, rows] = await Promise.all([countByStatus(), listRequests(status, search)]);

  // Warnings are advisory only: accepting is always allowed.
  let taken = new Set<string>();
  let conflicts = new Map<string, number>();
  let conflictCheckFailed = false;
  if (status === "pending") {
    const dates = [...new Set(rows.map((r) => r.date))];
    taken = await acceptedDates(dates);
    const upcoming = dates.filter((d) => d >= today());
    if (upcoming.length) {
      try {
        conflicts = await conflictCounts(await accessToken(owner.refreshToken), upcoming);
      } catch (error) {
        console.error("Calendar conflict check failed", error);
        conflictCheckFailed = true;
      }
    }
  }

  const tabHref = (s: Status) => `/admin?${new URLSearchParams({ status: s, ...(search && { q: search }) })}`;

  return (
    <main className="page">
      <header className="top">
        <h1>ניהול בקשות</h1>
        <form action={logout}>
          <button className="btn quiet">התנתקות</button>
        </form>
      </header>

      {notice && (
        <div className={`notice ${notice.tone}`} role="status">
          {notice.text}
        </div>
      )}
      {conflictCheckFailed && (
        <div className="notice warn" role="status">
          לא הצלחנו לבדוק התנגשויות ביומן. אפשר להמשיך, אבל כדאי להציץ ביומן.
        </div>
      )}

      <nav className="tabs" aria-label="סטטוס בקשות">
        {STATUSES.map((s) => (
          <Link key={s} href={tabHref(s)} aria-current={s === status ? "page" : undefined} className="tab">
            {TAB_LABEL[s]} <span className="count">{counts[s]}</span>
          </Link>
        ))}
      </nav>

      <form className="search" action="/admin" role="search">
        <input type="hidden" name="status" value={status} />
        <label className="sr-only" htmlFor="q">
          חיפוש לפי שם
        </label>
        <input id="q" name="q" type="search" defaultValue={search} placeholder="חיפוש לפי שם" maxLength={100} />
        <button className="btn">חיפוש</button>
        {search && (
          <Link href={`/admin?status=${status}`} className="btn quiet">
            ניקוי
          </Link>
        )}
      </form>

      {rows.length === 0 ? (
        <p className="empty">{search ? "לא נמצאו בקשות עם השם הזה." : EMPTY[status]}</p>
      ) : (
        <>
          <form id="bulk" action={deleteMany}>
            <input type="hidden" name="back" value={back} />
          </form>
          <BulkBar formId="bulk" />
          {rows.length >= LIST_LIMIT && (
            <div className="notice warn">מוצגות {LIST_LIMIT} הבקשות הראשונות בלבד. אפשר למחוק ישנות כדי לראות עוד.</div>
          )}
          <ul className="list">
            {rows.map((r) => (
              <Card key={r.id} r={r} back={back} duplicate={taken.has(r.date)} conflict={conflicts.get(r.date) ?? 0} />
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

function Card({ r, back, duplicate, conflict }: { r: Req; back: string; duplicate: boolean; conflict: number }) {
  const hidden = (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  return (
    <li className="card request">
      <div className="head">
        <label className="check">
          <input type="checkbox" name="ids" value={r.id} form="bulk" />
          <span className="sr-only">בחירת הבקשה של {r.name}</span>
        </label>
        <h2>{r.name}</h2>
        <span className={`badge ${r.status}`}>{TAB_LABEL[r.status]}</span>
      </div>
      <p className="date">{formatDate(r.date)}</p>
      <p className="reason">{r.reason}</p>

      {duplicate && <p className="flag">כבר אושרה בקשה אחרת לתאריך הזה.</p>}
      {conflict > 0 && (
        <p className="flag">{conflict === 1 ? "יש אירוע אחד ביומן" : `יש ${conflict} אירועים ביומן`} בתאריך הזה.</p>
      )}
      {r.status === "accepted" && !r.event_added && <p className="flag">האירוע עדיין לא נוסף ליומן.</p>}
      {r.status === "accepted" && r.event_added && <p className="ok-line">נוסף ליומן ✓</p>}

      <div className="actions">
        {r.status === "pending" && (
          <>
            <form action={decide}>
              {hidden}
              <input type="hidden" name="decision" value="accept" />
              <SubmitButton className="btn primary">אישור</SubmitButton>
            </form>
            <form action={decide}>
              {hidden}
              <input type="hidden" name="decision" value="decline" />
              <SubmitButton className="btn">דחייה</SubmitButton>
            </form>
          </>
        )}
        {r.status === "accepted" && !r.event_added && (
          <form action={addEvent}>
            {hidden}
            <SubmitButton className="btn primary">הוספה ליומן</SubmitButton>
          </form>
        )}
        {r.status !== "pending" && (
          <form action={undo}>
            {hidden}
            <SubmitButton className="btn quiet">החזרה להמתנה</SubmitButton>
          </form>
        )}
      </div>
    </li>
  );
}
