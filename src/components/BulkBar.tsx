"use client"; // Reads and reacts to checkbox state in the browser.

import { useEffect, useRef, useState } from "react"; // Hooks for the selection count and the select-all ref.
import { Icon } from "@/components/Icon"; // Shared SVG icons.

export function BulkBar({ formId }: { formId: string }) {
  const [chosen, setChosen] = useState(0); // How many request checkboxes are ticked.
  const [total, setTotal] = useState(0); // How many exist on the page.
  const all = useRef<HTMLInputElement>(null); // The select-all box, so we can set its indeterminate state.

  // The per-card checkboxes are server-rendered outside this component, so find them by selector.
  const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>(`input[name="ids"][form="${formId}"]`));

  useEffect(() => {
    const sync = () => {
      const list = Array.from(document.querySelectorAll<HTMLInputElement>(`input[name="ids"][form="${formId}"]`)); // Current checkboxes.
      const ticked = list.filter((box) => box.checked).length; // Count of ticked ones.
      setChosen(ticked); // Drives the label and the disabled state.
      setTotal(list.length); // Drives "select all" being checked.
      if (all.current) all.current.indeterminate = ticked > 0 && ticked < list.length; // Dash when only some are ticked.
    };
    sync(); // Initial read.
    document.addEventListener("change", sync); // One delegated listener catches every card checkbox.
    return () => document.removeEventListener("change", sync); // Clean up on unmount.
  }, [formId]);

  return (
    <div className="bulkbar">
      <label className="check">
        <input
          ref={all}
          type="checkbox"
          checked={total > 0 && chosen === total}
          onChange={(e) => {
            boxes().forEach((box) => (box.checked = e.target.checked)); // Tick or clear every card.
            document.dispatchEvent(new Event("change")); // Tell the listener the programmatic change happened.
          }}
        />
        <span>בחירת הכל</span>
        {/* Live count so people see what a bulk action will touch. */}
        <span className="selected" aria-live="polite">
          {chosen > 0 ? `${chosen} נבחרו` : ""}
        </span>
      </label>
      <button
        type="submit"
        form={formId}
        className="btn danger"
        disabled={chosen === 0} // Nothing to delete until something is chosen, so no silent no-op click.
        onClick={(e) => {
          const ok = confirm(`למחוק ${chosen} בקשות לצמיתות?\nאירועים שכבר נוספו ליומן Google לא יימחקו.`); // Final guard before a permanent delete.
          if (!ok) e.preventDefault(); // Cancel keeps everything.
        }}
      >
        <Icon name="trash" />
        מחיקת הנבחרים
      </button>
    </div>
  );
}
