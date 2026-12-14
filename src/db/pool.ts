import { readFileSync } from "node:fs";
import { rootCertificates } from "node:tls";

import pg from "pg";

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is required.");
}

const bundledSslCertificate = readFileSync(
  new URL("../../prod-ca-2021.crt", import.meta.url),
  "utf8",
).trim();
const sslCertificate =
  process.env.DB_SSL_CA?.replace(/\\n/gu, "\n").trim() || bundledSslCertificate;

const pool = new Pool({
  connectionString,
  ssl: {
    rejectUnauthorized: true,
    ca: [...rootCertificates, sslCertificate],
  },
  max: 5,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
  statement_timeout: 5_000,
  application_name: "lead-inbox-api",
});

pool.on("error", (error) => {
  console.error("Unexpected database pool error", error);
});

export const verifyDatabaseConnection = async (): Promise<void> => {
  await pool.query("select 1");
};

export default pool;
