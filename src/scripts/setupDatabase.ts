import "dotenv/config";

import { readFile } from "node:fs/promises";

import pool from "../db/pool.js";

const schemaFile = new URL("../../database.sql", import.meta.url);

const setupDatabase = async (): Promise<void> => {
  const schemaSql = await readFile(schemaFile, "utf8");
  const client = await pool.connect();

  try {
    await client.query("begin");
    await client.query(schemaSql);

    const verification = await client.query<{
      leadsTable: string | null;
      destinationsTable: string | null;
      notificationsTable: string | null;
      sessionsTable: string | null;
    }>(
      `
        select
          to_regclass('private.leads')::text as "leadsTable",
          to_regclass('private.notification_destinations')::text as "destinationsTable",
          to_regclass('private.notification_deliveries')::text as "notificationsTable",
          to_regclass('private.inbox_sessions')::text as "sessionsTable"
      `,
    );

    const tables = verification.rows[0];
    if (
      tables?.leadsTable !== "private.leads" ||
      tables.destinationsTable !== "private.notification_destinations" ||
      tables.notificationsTable !== "private.notification_deliveries" ||
      tables.sessionsTable !== "private.inbox_sessions"
    ) {
      throw new Error("Database setup completed without creating all required tables.");
    }

    await client.query("commit");
    console.log(
      "Database setup complete: leads, notification destinations, deliveries, and inbox sessions are ready.",
    );
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
};

try {
  await setupDatabase();
} catch (error) {
  console.error("Database setup failed", error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
