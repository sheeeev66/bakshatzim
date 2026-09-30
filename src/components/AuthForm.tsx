"use client";
import Link from "next/link";
import { useActionState } from "react";
import { loginAction, registerAction, type AuthState } from "@/app/actions";
import { authErrorText } from "@/lib/labels";
import { SubmitButton } from "./SubmitButton";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const [state, action] = useActionState<AuthState, FormData>(mode === "login" ? loginAction : registerAction, {});
  const login = mode === "login";
  return (
    <form action={action} className="card form narrow">
      <h1>{login ? "התחברות" : "הרשמה"}</h1>
      {state.error && <div className="notice notice-error" role="alert">{authErrorText(state.error)}</div>}
      <div className="field">
        <label htmlFor="email">אימייל</label>
        <input id="email" name="email" type="email" required autoComplete="email" dir="ltr" maxLength={254} />
      </div>
      <div className="field">
        <label htmlFor="password">סיסמה</label>
        <input id="password" name="password" type="password" required minLength={login ? undefined : 8} maxLength={128}
          autoComplete={login ? "current-password" : "new-password"} dir="ltr" />
        {!login && <p className="hint">לפחות 8 תווים</p>}
      </div>
      <SubmitButton pendingText="רגע…">{login ? "התחברות" : "יצירת חשבון"}</SubmitButton>
      <p className="hint">
        {login ? <>אין לך חשבון? <Link href="/register">הרשמה</Link></> : <>כבר רשום/ה? <Link href="/login">התחברות</Link></>}
      </p>
    </form>
  );
}
