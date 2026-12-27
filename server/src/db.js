import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

import pg from "pg";

const schema = (name) => fs.readFileSync(new URL(name, import.meta.url), "utf8");
let pool, sqlite;
if (config.databaseUrl) {
  let url;
  try {
    url = new URL(config.databaseUrl);
  } catch {
    throw new Error("Invalid DATABASE_URL. Use a PostgreSQL URI.");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.port === "6543") {
    throw new Error("Use a direct PostgreSQL or Supabase Session pooler URI on port 5432.");
  }
  // Enforce certificate verification independently of URI options.
  url.search = "";
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  pool = new pg.Pool({
    connectionString: url.href,
    max: 5,
    connectionTimeoutMillis: 10000,
    ssl: local ? false : { rejectUnauthorized: true, ca: config.databaseCa || undefined },
    onConnect: (client) => client.query("SET search_path TO mindlink"),
    types: {
      // Return BIGINT timestamps, IDs and counts as numbers like SQLite.
      getTypeParser: (oid, format) => oid === 20 ? Number : pg.types.getTypeParser(oid, format),
    },
  });
  pool.on("error", (err) => console.error("PostgreSQL connection lost", err.code));
  await pool.query(schema("./postgres.sql"));
} else {
  fs.mkdirSync(path.dirname(config.databaseFile), { recursive: true });
  sqlite = new DatabaseSync(config.databaseFile);
  sqlite.exec(schema("./sqlite.sql"));
}

function pgSql(sql) {
  let index = 0;
  return sql.replaceAll("?", () => "$" + ++index);
}

export const db = {
  prepare(sql) {
    if (sqlite) return sqlite.prepare(sql);
    const text = pgSql(sql);
    const query = (...args) => pool.query(text, args);
    return {
      run: query,
      get: async (...args) => (await query(...args)).rows[0],
      all: async (...args) => (await query(...args)).rows,
    };
  },
  close: () => pool ? pool.end() : sqlite.close(),
};

// Run a batch on one connection. SQLite must not yield inside its transaction.
export async function transaction(statements) {
  if (sqlite) {
    sqlite.exec("BEGIN");
    try {
      for (const [sql, args] of statements) sqlite.prepare(sql).run(...args);
      sqlite.exec("COMMIT");
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [sql, args] of statements) await client.query(pgSql(sql), args);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export const newId = (bytes = 9) => crypto.randomBytes(bytes).toString("base64url");

const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function newInviteCode() {
  const bytes = crypto.randomBytes(8);
  let code = "";
  for (let i = 0; i < 8; i++) code += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export const USER_COLORS = [
  "#22d3ee",
  "#a78bfa",
  "#f472b6",
  "#fb923c",
  "#4ade80",
  "#facc15",
  "#60a5fa",
  "#f87171",
  "#2dd4bf",
  "#c084fc",
];
