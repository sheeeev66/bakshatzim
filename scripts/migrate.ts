import { databasePath } from "../src/lib/config";
import { migrate, openDb } from "../src/lib/db";

const db = openDb(databasePath());
const ran = migrate(db);
console.log(ran.length ? `Applied: ${ran.join(", ")}` : "Database is up to date.");
