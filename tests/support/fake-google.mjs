// A fake of the Google endpoints this app uses (OAuth token + Calendar events), for browser tests.
// It enforces the behaviours that matter: reserved ids after deletion (409), 410 on re-delete, and
// switchable failures. Controlled through /__control/* by the tests.
import http from "node:http";

const OWNER = "owner@example.com";
const CAL = "/calendar/v3/calendars/primary/events";
const SCOPE = "https://www.googleapis.com/auth/calendar.events";

export function startFakeGoogle(port) {
  let events = new Map();
  let failures = new Set(); // "token" | "insert" | "delete" | "list"
  let calls = [];

  const send = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const readBody = async (req) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks).toString("utf8");
  };
  const idToken = (email) => `h.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString("base64url")}.s`;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://fake");
    const raw = await readBody(req);
    if (url.pathname.startsWith("/__control")) {
      if (url.pathname === "/__control/reset") { events = new Map(); failures = new Set(); calls = []; return send(res, 200, {}); }
      if (url.pathname === "/__control/fail") { failures = new Set(JSON.parse(raw)); return send(res, 200, {}); }
      if (url.pathname === "/__control/seed") { const e = JSON.parse(raw); events.set(e.id, e); return send(res, 200, {}); }
      if (url.pathname === "/__control/events") return send(res, 200, [...events.values()]);
      if (url.pathname === "/__control/calls") return send(res, 200, calls);
      return send(res, 404, {});
    }
    calls.push(`${req.method} ${url.pathname}`);

    if (url.pathname === "/token") {
      const form = new URLSearchParams(raw);
      if (form.get("grant_type") === "refresh_token") {
        if (failures.has("token")) return send(res, 400, { error: "invalid_grant" });
        return send(res, 200, { access_token: "fake-access", expires_in: 3600 });
      }
      const code = form.get("code");
      if (code === "OWNER" || code === "NOCAL") {
        return send(res, 200, {
          access_token: "fake-access",
          refresh_token: "fake-refresh",
          scope: code === "NOCAL" ? "openid email" : `openid email ${SCOPE}`,
          id_token: idToken(OWNER),
        });
      }
      if (code === "INTRUDER") return send(res, 200, { access_token: "x", refresh_token: "y", scope: `openid email ${SCOPE}`, id_token: idToken("intruder@example.com") });
      return send(res, 400, { error: "invalid_grant" });
    }

    if (!req.headers.authorization?.startsWith("Bearer fake-access")) return send(res, 401, { error: "unauthorized" });

    if (url.pathname === CAL && req.method === "POST") {
      if (failures.has("insert")) return send(res, 500, { error: "boom" });
      const body = JSON.parse(raw);
      if (events.has(body.id)) return send(res, 409, { error: "exists" });
      events.set(body.id, { ...body, status: "confirmed" });
      return send(res, 200, events.get(body.id));
    }
    if (url.pathname === CAL && req.method === "GET") {
      if (failures.has("list")) return send(res, 500, { error: "boom" });
      return send(res, 200, { items: [...events.values()] });
    }
    if (url.pathname.startsWith(`${CAL}/`)) {
      const id = url.pathname.slice(CAL.length + 1);
      const event = events.get(id);
      if (req.method === "GET") return event ? send(res, 200, event) : send(res, 404, {});
      if (req.method === "PUT") {
        if (!event) return send(res, 404, {});
        events.set(id, { ...JSON.parse(raw), id });
        return send(res, 200, events.get(id));
      }
      if (req.method === "DELETE") {
        if (failures.has("delete")) return send(res, 500, { error: "boom" });
        if (!event) return send(res, 404, {});
        if (event.status === "cancelled") return send(res, 410, {});
        events.set(id, { ...event, status: "cancelled" }); // the id stays reserved, like the real API
        return send(res, 204);
      }
    }
    return send(res, 404, { error: "not found" });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ close: () => new Promise((d) => server.close(d)) })));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await startFakeGoogle(Number(process.env.FAKE_GOOGLE_PORT ?? 54331));
  console.log("fake google listening");
}
