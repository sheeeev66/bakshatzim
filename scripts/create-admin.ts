// Creates the single administrator. Requires shell access to the server, so nobody can self-assign the role.
// Usage: npm run admin:create -- admin@example.com        (password is prompted, hidden)
//        ADMIN_PASSWORD=... npm run admin:create -- admin@example.com   (non-interactive)
import { createInterface } from "node:readline";
import { createAdmin } from "../src/lib/auth";
import { databasePath } from "../src/lib/config";
import { migrate, openDb } from "../src/lib/db";

function promptHidden(q: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    // Mute echo while typing.
    const w = (rl as unknown as { _writeToOutput: (s: string) => void });
    w._writeToOutput = (s: string) => { if (s.includes(q)) process.stdout.write(s); };
    rl.question(q, (a) => { rl.close(); process.stdout.write("\n"); resolve(a); });
  });
}

async function main() {
  const email = process.argv[2];
  if (!email) throw new Error("Usage: npm run admin:create -- <email>");
  const password = process.env.ADMIN_PASSWORD ?? (await promptHidden("Password (min 8 chars): "));
  const db = openDb(databasePath());
  migrate(db);
  const existing = db.prepare("SELECT email FROM users WHERE role='admin'").get() as { email: string } | undefined;
  if (existing) throw new Error(`An administrator already exists (${existing.email}).`);
  const user = await createAdmin({ db, now: () => new Date() }, email, password);
  console.log(`Administrator created: ${user.email}`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
