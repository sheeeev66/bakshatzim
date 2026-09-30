import { NOTICES } from "@/lib/labels";

export function NoticeBanner({ code }: { code?: string }) {
  const n = code ? NOTICES[code] : undefined;
  if (!n) return null;
  return (
    <div className={`notice notice-${n.kind}`} role={n.kind === "error" ? "alert" : "status"}>
      {n.text}
    </div>
  );
}
