import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { authUrl } from "@/lib/google";
import { STATE_COOKIE } from "@/lib/session";

export function GET(request: NextRequest) {
  const state = randomBytes(16).toString("hex");
  const response = NextResponse.redirect(authUrl(new URL(request.url).origin, state));
  response.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth",
    maxAge: 600,
  });
  return response;
}
