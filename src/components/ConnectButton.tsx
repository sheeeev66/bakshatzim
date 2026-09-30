"use client";
import { useActionState, useEffect } from "react";
import { connectGoogleAction, type ConnectState } from "@/app/actions";
import { SubmitButton } from "./SubmitButton";

export function ConnectButton({ children }: { children: React.ReactNode }) {
  const [state, action] = useActionState<ConnectState>(connectGoogleAction, {});
  useEffect(() => {
    if (state.url) window.location.assign(state.url);
  }, [state.url]);
  return (
    <form action={action}>
      <SubmitButton pendingText="מעביר ל-Google…">{children}</SubmitButton>
    </form>
  );
}
