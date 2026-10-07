// Preloaded into the Next.js server (NODE_OPTIONS=--import) so its server-side calls to Google
// reach the fake instead. Test-only: nothing in src/ knows about this.
const target = process.env.FAKE_GOOGLE_URL;
const original = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://oauth2.googleapis.com/")) return original(url.replace("https://oauth2.googleapis.com", target), init);
  if (url.startsWith("https://www.googleapis.com/")) return original(url.replace("https://www.googleapis.com", target), init);
  return original(input, init);
};
