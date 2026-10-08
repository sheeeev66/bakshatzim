"use client"; // Needs client-side form status, so this cannot be a server component.

import { useFormStatus } from "react-dom"; // Reports whether the parent <form>'s action is still running.
import type { ReactNode } from "react"; // Type for the button label passed as children.

// A submit button that shows a spinner and blocks repeat clicks while its form's action runs.
export function SubmitButton({ className, children }: { className: string; children: ReactNode }) {
  const { pending } = useFormStatus(); // True from the click until the server action finishes.

  return (
    <button className={className} disabled={pending} aria-busy={pending}>
      {/* disabled stops double clicks; aria-busy tells screen readers the action is in progress */}
      {pending && <span className="spinner" aria-hidden="true" />}
      {/* The spinner only renders while the action is running; it is decorative, so hidden from assistive tech */}
      {children}
      {/* The original label stays, so the button keeps its size and meaning */}
    </button>
  );
}
