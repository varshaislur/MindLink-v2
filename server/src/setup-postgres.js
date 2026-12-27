import { config } from "./config.js";

if (!config.databaseUrl) {
  throw new Error("Add the Supabase Session pooler URI to DATABASE_URL in server/.env first.");
}

const { db } = await import("./db.js");
try {
  const tables = await db.prepare(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'mindlink' AND rowsecurity",
  ).all();
  for (const name of ["users", "projects", "members", "snapshots"]) {
    if (!tables.some((row) => row.tablename === name)) throw new Error("Missing protected table " + name);
  }
  console.log("PostgreSQL ready. Verified users, projects, members and snapshots in schema mindlink.");
} finally {
  await db.close();
}
