"use client";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { submitRequestAction, type SubmitState } from "@/app/actions";
import { LIMITS, validateRequestInput, type FieldErrors } from "@/lib/validation";
import { SubmitButton } from "./SubmitButton";

const SERVER_MESSAGES: Record<string, string> = {
  rate_limited: "נשלחו יותר מדי בקשות. יש להמתין ולנסות שוב מאוחר יותר.",
  invalid: "הקלט אינו תקין. יש לרענן את העמוד ולנסות שוב.",
};

export function RequestForm({ today, initialKey }: { today: string; initialKey: string }) {
  const [state, action] = useActionState<SubmitState, FormData>(submitRequestAction, { status: "idle" });
  const [key, setKey] = useState(initialKey);
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const live = useRef<HTMLDivElement>(null);

  // A successful submission gets a fresh key (so the next request is a new one); failures keep it,
  // so a retry of the same submission can never create a second request.
  useEffect(() => {
    if (state.status === "success") {
      formRef.current?.reset();
      setKey(crypto.randomUUID());
      live.current?.focus();
    }
  }, [state]);

  const errors = { ...state.errors, ...clientErrors };
  const v = state.values;

  return (
    <>
      <div ref={live} tabIndex={-1} aria-live="polite" className="live">
        {state.status === "success" && (
          <div className="notice notice-success" role="status">
            הבקשה נשלחה וממתינה לאישור. <Link href="/my">לצפייה בהבקשות שלי</Link>
          </div>
        )}
        {state.status === "error" && state.message && (
          <div className="notice notice-error" role="alert">
            {SERVER_MESSAGES[state.message] ?? "אירעה שגיאה. יש לנסות שוב."}
          </div>
        )}
      </div>
      <form
        ref={formRef}
        action={action}
        noValidate
        className="card form"
        onSubmit={(e) => {
          const fd = new FormData(e.currentTarget);
          const r = validateRequestInput({ name: fd.get("name"), date: fd.get("date"), reason: fd.get("reason") }, today);
          if (!r.ok) {
            e.preventDefault();
            setClientErrors(r.errors);
            const first = Object.keys(r.errors)[0];
            (e.currentTarget.elements.namedItem(first === "date" ? "date" : first) as HTMLElement | null)?.focus();
          } else setClientErrors({});
        }}
      >
        <input type="hidden" name="key" value={key} />
        <Field id="name" label="שם" error={errors.name}>
          <input id="name" name="name" type="text" maxLength={LIMITS.name} required defaultValue={v?.name} autoComplete="name"
            aria-invalid={!!errors.name} aria-describedby={errors.name ? "name-err" : undefined} />
        </Field>
        <Field id="date" label="תאריך" error={errors.date}>
          <input id="date" name="date" type="date" min={today} required defaultValue={v?.date}
            aria-invalid={!!errors.date} aria-describedby={errors.date ? "date-err" : undefined} />
        </Field>
        <Field id="reason" label="סיבה" error={errors.reason}>
          <textarea id="reason" name="reason" rows={5} maxLength={LIMITS.reason} required defaultValue={v?.reason}
            aria-invalid={!!errors.reason} aria-describedby={errors.reason ? "reason-err" : undefined} />
        </Field>
        <SubmitButton pendingText="שולח…">שליחת בקשה</SubmitButton>
      </form>
    </>
  );
}

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label} <span aria-hidden="true" className="req">*</span></label>
      {children}
      {error && <p id={`${id}-err`} className="field-error">{error}</p>}
    </div>
  );
}
