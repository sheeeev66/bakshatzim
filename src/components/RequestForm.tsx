"use client"; // Uses hooks for form state, so this runs in the browser.

import { useActionState, useState } from "react"; // Server-action state, plus local state for the counter and reset.
import { submitRequest, type FormState } from "@/app/actions"; // The server action and its state type.
import { Icon } from "@/components/Icon"; // Shared SVG icons.
import { LIMITS } from "@/lib/validate"; // Max lengths shared with the server validation.

const initial: FormState = { status: "idle" }; // State before the first submit.

// Outer shell: lets "send another" remount the form with fresh state by bumping a key.
export function RequestForm({ min, max }: { min: string; max: string }) {
  const [round, setRound] = useState(0); // Changing this key resets the inner form completely.
  return <Form key={round} min={min} max={max} again={() => setRound((n) => n + 1)} />;
}

function Form({ min, max, again }: { min: string; max: string; again: () => void }) {
  const [state, action, pending] = useActionState(submitRequest, initial); // pending is true while the server runs.
  const [reasonLength, setReasonLength] = useState(state.values?.reason?.length ?? 0); // Live character count.

  if (state.status === "ok") {
    return (
      // role=status announces the confirmation to screen readers without stealing focus.
      <div className="done" role="status">
        <span className="done-mark">
          <Icon name="check" size={28} />
        </span>
        <h2>הבקשה נשלחה לאישור</h2>
        <p className="lead" style={{ marginBottom: 0 }}>
          תודה! תקבלו מענה לאחר שהבקשה תיבדק.
        </p>
        {/* Offers the obvious next step instead of a dead end. */}
        <button type="button" className="btn" onClick={again}>
          שליחת בקשה נוספת
        </button>
      </div>
    );
  }

  const near = reasonLength > LIMITS.reason * 0.9; // Highlight the counter once 90% of the limit is used.

  return (
    <form action={action} className="stack">
      {state.status === "error" && (
        <div className="notice err" role="alert">
          <Icon name="alert" />
          <span>{state.message}</span>
        </div>
      )}
      <label className="field">
        <span>שם</span>
        <input name="name" required maxLength={LIMITS.name} defaultValue={state.values?.name} autoComplete="name" />
      </label>
      <div className="field">
        <label htmlFor="date">תאריך</label>
        <input id="date" type="date" name="date" required min={min} max={max} defaultValue={state.values?.date} aria-describedby="date-hint" />
        {/* Tells people the allowed window up front instead of failing after submit. */}
        <span className="hint" id="date-hint">
          אפשר לבחור תאריך מהיום ועד {formatShort(max)}.
        </span>
      </div>
      <div className="field">
        <label htmlFor="reason">סיבה</label>
        <textarea
          id="reason"
          name="reason"
          required
          rows={5}
          maxLength={LIMITS.reason}
          defaultValue={state.values?.reason}
          aria-describedby="reason-hint"
          onChange={(e) => setReasonLength(e.target.value.length)} // Keeps the counter in step with typing.
        />
        <span className="hint hint-row" id="reason-hint">
          <span>כמה מילים על הבקשה.</span>
          <span className={`counter${near ? " near" : ""}`} dir="ltr">
            {reasonLength}/{LIMITS.reason}
          </span>
        </span>
      </div>
      {/* Honeypot: hidden from people, tempting to bots. */}
      <div className="trap" aria-hidden="true">
        <label>
          אל תמלאו שדה זה
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <button className="btn primary wide" disabled={pending} aria-busy={pending}>
        {pending && <span className="spinner" aria-hidden="true" />}
        {pending ? "שולח…" : "שליחת בקשה"}
      </button>
    </form>
  );
}

// Formats a yyyy-mm-dd string as a short Hebrew date, e.g. "15 בנוב׳ 2026".
function formatShort(iso: string) {
  const [y, m, d] = iso.split("-").map(Number); // Split into numeric parts.
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("he-IL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }); // UTC avoids off-by-one from time zones.
}
