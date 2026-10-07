"use client";

export function BulkBar({ formId }: { formId: string }) {
  const boxes = () =>
    Array.from(document.querySelectorAll<HTMLInputElement>(`input[name="ids"][form="${formId}"]`));

  return (
    <div className="bulkbar">
      <label className="check">
        <input type="checkbox" onChange={(e) => boxes().forEach((box) => (box.checked = e.target.checked))} />
        <span>בחירת הכל</span>
      </label>
      <button
        type="submit"
        form={formId}
        className="btn danger"
        onClick={(e) => {
          const chosen = boxes().filter((box) => box.checked).length;
          const ok =
            chosen === 0 ||
            confirm(`למחוק ${chosen} בקשות לצמיתות?\nאירועים שכבר נוספו ליומן Google לא יימחקו.`);
          if (!ok) e.preventDefault();
        }}
      >
        מחיקת הנבחרים
      </button>
    </div>
  );
}
