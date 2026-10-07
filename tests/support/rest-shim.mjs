// A small stand-in for Supabase's PostgREST layer, backed by a real Postgres database.
// It implements only the request shapes this app's supabase-js calls produce, so tests exercise
// the real SQL schema, constraints and query semantics without needing a Supabase project.
import http from "node:http";
import pg from "pg";

pg.types.setTypeParser(1082, (value) => value); // keep `date` columns as YYYY-MM-DD strings

const TABLES = new Set(["requests", "sessions"]);
const COLUMN = /^[a-z_][a-z0-9_]*$/;

function fail(res, status, message, code = "PGRST000") {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ message, code, details: null, hint: null }));
}

function parseIn(list) {
  // in.(a,b,"c d")
  const inner = list.slice(1, -1);
  return inner.length ? inner.match(/"(?:[^"\\]|\\.)*"|[^,]+/g).map((v) => v.replace(/^"|"$/g, "")) : [];
}

function buildWhere(params, values) {
  const clauses = [];
  const ops = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=" };
  for (const [key, raw] of params) {
    if (["select", "order", "limit", "offset"].includes(key)) continue;
    if (!COLUMN.test(key)) throw new Error(`bad column ${key}`);
    const dot = raw.indexOf(".");
    const op = raw.slice(0, dot);
    const operand = raw.slice(dot + 1);
    if (op === "in") {
      values.push(parseIn(operand));
      clauses.push(`${key}::text = ANY($${values.length}::text[])`);
    } else if (op === "ilike") {
      values.push(operand.replaceAll("*", "%"));
      clauses.push(`${key} ILIKE $${values.length}`);
    } else if (ops[op]) {
      values.push(operand);
      clauses.push(`${key} ${ops[op]} $${values.length}`);
    } else {
      throw new Error(`unsupported operator ${op}`);
    }
  }
  return clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
}

function columns(params) {
  const select = params.get("select");
  if (!select || select === "*") return "*";
  return select.split(",").map((c) => {
    if (!COLUMN.test(c.trim())) throw new Error(`bad column ${c}`);
    return c.trim();
  }).join(", ");
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
}

export function startShim({ databaseUrl, port }) {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://shim");
      const match = url.pathname.match(/^\/rest\/v1\/([a-z_]+)$/);
      if (!match || !TABLES.has(match[1])) return fail(res, 404, "unknown route");
      const table = match[1];
      const prefer = String(req.headers.prefer ?? "");
      const wantRows = prefer.includes("return=representation");
      const wantCount = prefer.includes("count=exact");
      const single = String(req.headers.accept ?? "").includes("vnd.pgrst.object");
      const values = [];
      let sql;
      let rows;

      if (req.method === "GET" || req.method === "HEAD") {
        const where = buildWhere(url.searchParams, values);
        const order = url.searchParams.get("order");
        const orderSql = order
          ? ` ORDER BY ${order.split(",").map((o) => {
              const [col, dir = "asc"] = o.split(".");
              if (!COLUMN.test(col) || !["asc", "desc"].includes(dir)) throw new Error("bad order");
              return `${col} ${dir}`;
            }).join(", ")}`
          : "";
        const limit = Math.min(Number(url.searchParams.get("limit") ?? 1000), 1000);
        const total = (await pool.query(`SELECT count(*)::int AS n FROM ${table}${where}`, values)).rows[0].n;
        rows = req.method === "HEAD" ? [] : (await pool.query(`SELECT ${columns(url.searchParams)} FROM ${table}${where}${orderSql} LIMIT ${limit}`, values)).rows;
        const headers = { "content-type": "application/json" };
        if (wantCount) headers["content-range"] = `${total === 0 ? "*" : `0-${total - 1}`}/${total}`;
        if (single) {
          if (rows.length !== 1) return fail(res, 406, "JSON object requested, multiple (or no) rows returned", "PGRST116");
          res.writeHead(200, headers);
          return res.end(JSON.stringify(rows[0]));
        }
        res.writeHead(200, headers);
        return res.end(req.method === "HEAD" ? undefined : JSON.stringify(rows));
      }

      if (req.method === "POST") {
        const body = await readBody(req);
        const items = Array.isArray(body) ? body : [body];
        rows = [];
        for (const item of items) {
          const keys = Object.keys(item);
          keys.forEach((k) => { if (!COLUMN.test(k)) throw new Error(`bad column ${k}`); });
          const insertValues = keys.map((k) => item[k]);
          const result = await pool.query(
            keys.length
              ? `INSERT INTO ${table} (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING *`
              : `INSERT INTO ${table} DEFAULT VALUES RETURNING *`,
            insertValues,
          );
          rows.push(...result.rows);
        }
        res.writeHead(201, { "content-type": "application/json" });
        return res.end(wantRows ? JSON.stringify(rows) : undefined);
      }

      if (req.method === "PATCH") {
        const body = await readBody(req);
        const keys = Object.keys(body);
        keys.forEach((k) => { if (!COLUMN.test(k)) throw new Error(`bad column ${k}`); });
        keys.forEach((k) => values.push(body[k]));
        const set = keys.map((k, i) => `${k} = $${i + 1}`).join(", ");
        const where = buildWhere(url.searchParams, values);
        rows = (await pool.query(`UPDATE ${table} SET ${set}${where} RETURNING ${columns(url.searchParams)}`, values)).rows;
        res.writeHead(wantRows ? 200 : 204, { "content-type": "application/json" });
        return res.end(wantRows ? JSON.stringify(rows) : undefined);
      }

      if (req.method === "DELETE") {
        const where = buildWhere(url.searchParams, values);
        rows = (await pool.query(`DELETE FROM ${table}${where} RETURNING ${columns(url.searchParams)}`, values)).rows;
        res.writeHead(wantRows ? 200 : 204, { "content-type": "application/json" });
        return res.end(wantRows ? JSON.stringify(rows) : undefined);
      }

      return fail(res, 405, "method not allowed");
    } catch (error) {
      return fail(res, 400, String(error.message ?? error), error.code ?? "PGRST000");
    }
  });
  return new Promise((resolve) =>
    server.listen(port, "127.0.0.1", () =>
      resolve({
        pool,
        port: server.address().port,
        close: () => new Promise((done) => server.close(() => pool.end().then(done))),
      }),
    ),
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await startShim({ databaseUrl: process.env.TEST_DATABASE_URL, port: Number(process.env.SHIM_PORT ?? 54330) });
  console.log("rest shim listening");
}
