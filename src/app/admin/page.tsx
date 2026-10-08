import Link from "next/link";
import { addEvent, decide, deleteMany, logout, undo } from "@/app/actions";
import { BulkBar } from "@/components/BulkBar";
import { Icon } from "@/components/Icon";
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
      <main id="main" className="page narrow">
        <header className="top">
          <div className="brand">
            <span className="brand-mark">
              <Icon name="shield" size={22} /> {/* Shield signals a protected area. */}
            </span>
            <h1>ניהול בקשות</h1>
          </div>
          <Link href="/" className="muted-link">
            לטופס הבקשה
          </Link>
        </header>
        {notice && <Notice tone={notice.tone} text={notice.text} role="alert" />}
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
    <main id="main" className="page">
      <header className="top">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="calendar" size={22} />
          </span>
          <h1>ניהול בקשות</h1>
        </div>
        <form action={logout}>
          <button className="btn quiet">
            <Icon name="logout" />
            התנתקות
          </button>
        </form>
      </header>

      {notice && <Notice tone={notice.tone} text={notice.text} role="status" />}
      {conflictCheckFailed && (
        <Notice tone="warn" text="לא הצלחנו לבדוק התנגשויות ביומן. אפשר להמשיך, אבל כדאי להציץ ביומן." role="status" />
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
        <div className="search-box">
          <label className="sr-only" htmlFor="q">
            חיפוש לפי שם
          </label>
          <Icon name="search" />
          <input id="q" name="q" type="search" defaultValue={search} placeholder="חיפוש לפי שם" maxLength={100} />
        </div>
        <button className="btn">חיפוש</button>
        {search && (
          <Link href={`/admin?status=${status}`} className="btn quiet">
            ניקוי
          </Link>
        )}
      </form>

      {rows.length === 0 ? (
        <div className="empty">
          <Icon name="inbox" size={48} />
          <p>{search ? "לא נמצאו בקשות עם השם הזה." : EMPTY[status]}</p>
        </div>
      ) : (
        <>
          <form id="bulk" action={deleteMany}>
            <input type="hidden" name="back" value={back} />
          </form>
          <BulkBar formId="bulk" />
          {rows.length >= LIST_LIMIT && (
            <Notice tone="warn" text={`מוצגות ${LIST_LIMIT} הבקשות הראשונות בלבד. אפשר למחוק ישנות כדי לראות עוד.`} />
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

// A status banner: the icon pairs with colour so meaning never relies on colour alone.
function Notice({ tone, text, role }: { tone: "ok" | "warn" | "err"; text: string; role?: "status" | "alert" }) {
  return (
    <div className={`notice ${tone}`} role={role}>
      <Icon name={tone === "ok" ? "check" : tone === "warn" ? "info" : "alert"} />
      <span>{text}</span>
    </div>
  );
}

// An inline advisory line on a request card.
function Flag({ text }: { text: string }) {
  return (
    <p className="flag">
      <Icon name="alert" />
      <span>{text}</span>
    </p>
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
      <p className="date">
        <Icon name="calendar" />
        {formatDate(r.date)}
      </p>
      <p className="reason">{r.reason}</p>

      {duplicate && <Flag text="כבר אושרה בקשה אחרת לתאריך הזה." />}
      {conflict > 0 && (
        <Flag text={`${conflict === 1 ? "יש אירוע אחד ביומן" : `יש ${conflict} אירועים ביומן`} בתאריך הזה.`} />
      )}
      {r.status === "accepted" && !r.event_added && <Flag text="האירוע עדיין לא נוסף ליומן." />}
      {r.status === "accepted" && r.event_added && (
        <p className="ok-line">
          <Icon name="check" /> נוסף ליומן
        </p>
      )}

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
            <SubmitButton className="btn quiet">
              <Icon name="undo" />
              החזרה להמתנה
            </SubmitButton>
          </form>
        )}
      </div>
    </li>
  );
}
