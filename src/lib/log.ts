// Structured logs. Never pass request reasons, tokens, or secrets to these.
export function log(event: string, fields: Record<string, string | number | boolean | null | undefined> = {}) {
  if (process.env.NODE_ENV === "test") return;
  console.log(JSON.stringify({ t: new Date().toISOString(), event, ...fields }));
}
