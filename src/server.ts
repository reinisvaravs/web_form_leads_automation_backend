import "dotenv/config";

import app from "./app.js";
import pool, { verifyDatabaseConnection } from "./db/pool.js";

const DEFAULT_PORT = 4000;
const configuredPort = Number.parseInt(process.env.PORT ?? "", 10);
const port = Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort : DEFAULT_PORT;

const startServer = async (): Promise<void> => {
  try {
    await verifyDatabaseConnection();
    console.log("Database connection established");

    app.listen(port, () => {
      console.log(`Lead Inbox API listening on http://localhost:${port}`);
    });
  } catch (error) {
    console.error("Failed to start Lead Inbox API", error);
    await pool.end();
    process.exitCode = 1;
  }
};

void startServer();
