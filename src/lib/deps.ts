import { getDb, type Db } from "./db";
import { getGoogle } from "./google";
import type { GoogleApi } from "./google/types";

export interface Deps {
  db: Db;
  google: GoogleApi;
  now: () => Date;
}

export function getDeps(): Deps {
  return { db: getDb(), google: getGoogle(), now: () => new Date() };
}

export interface Actor {
  id: string;
  role: "admin" | "requester";
}

/** Expected, user-presentable failures. `code` is mapped to Hebrew text in the UI layer. */
export class AppError extends Error {
  constructor(
    public code:
      | "forbidden"
      | "not_found"
      | "already_processed"
      | "calendar_not_ready"
      | "invalid"
      | "rate_limited"
      | "busy"
      | "not_failed",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "AppError";
  }
}

export function requireAdmin(actor: Actor): void {
  if (actor.role !== "admin") throw new AppError("forbidden");
}
