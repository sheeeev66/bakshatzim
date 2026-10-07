"use client";

import { useActionState } from "react";
import { submitRequest, type FormState } from "@/app/actions";
import { LIMITS } from "@/lib/validate";

const initial: FormState = { status: "idle" };

export function RequestForm({ min, max }: { min: string; max: string }) {
  const [state, action, pending] = useActionState(submitRequest, initial);

  if (state.status === "ok") {
    return (
      <div className="notice ok" role="status">
        <strong>הבקשה נשלחה לאישור.</strong> תודה!
      </div>
    );
  }

  return (
    <form action={action} className="stack">
      {state.status === "error" && (
        <div className="notice err" role="alert">
          {state.message}
        </div>
      )}
      <label className="field">
        <span>שם</span>
        <input name="name" required maxLength={LIMITS.name} defaultValue={state.values?.name} autoComplete="name" />
      </label>
      <label className="field">
        <span>תאריך</span>
        <input type="date" name="date" required min={min} max={max} defaultValue={state.values?.date} />
      </label>
      <label className="field">
        <span>סיבה</span>
        <textarea name="reason" required rows={5} maxLength={LIMITS.reason} defaultValue={state.values?.reason} />
      </label>
      {/* Honeypot: hidden from people, tempting to bots. */}
      <div className="trap" aria-hidden="true">
        <label>
          אל תמלאו שדה זה
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <button className="btn primary" disabled={pending}>
        {pending ? "שולח…" : "שליחת בקשה"}
      </button>
    </form>
  );
}
