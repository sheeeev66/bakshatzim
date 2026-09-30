import { STATUS_LABEL, SYNC_LABEL } from "@/lib/labels";
import type { RequestStatus, SyncStatus } from "@/lib/requests";

export function StatusBadge({ status }: { status: RequestStatus }) {
  return <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>;
}

/** Calendar confirmation is shown separately from the decision, and only exists for accepted requests. */
export function SyncBadge({ status }: { status: SyncStatus | null }) {
  if (!status) return null;
  const icon = status === "synced" ? "✓ " : status === "failed" ? "! " : "… ";
  return <span className={`badge sync-${status}`}>{icon}{SYNC_LABEL[status]}</span>;
}
