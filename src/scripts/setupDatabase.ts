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

    const verification = await client.query<{ leadsTable: string | null }>(
      `select to_regclass('private.leads')::text as "leadsTable"`,
    );

    if (verification.rows[0]?.leadsTable !== "private.leads") {
      throw new Error("Database setup completed without creating private.leads.");
    }

    await client.query("commit");
    console.log("Database setup complete: private.leads is ready.");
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
