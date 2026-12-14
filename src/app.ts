import connectPgSimple from "connect-pg-simple";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import session from "express-session";

import pool from "./db/pool.js";
import inboxRouter from "./routes/inbox.js";
import leadsRouter from "./routes/leads.js";

const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error("SESSION_SECRET must contain at least 32 characters.");
}

const PostgresSessionStore = connectPgSimple(session);

const app = express();

app.disable("x-powered-by");
if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));
app.use(helmet());
app.use(
  cors({
    origin: process.env.FRONTEND_URL ?? "http://localhost:5173",
    credentials: true,
  }),
);
app.use(express.json({ limit: "100kb" }));
app.use(
  session({
    store: new PostgresSessionStore({
      pool,
      schemaName: "private",
      tableName: "inbox_sessions",
      createTableIfMissing: false,
    }),
    secret: sessionSecret,
    name: "lead-inbox.sid",
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 8 * 60 * 60 * 1000,
    },
  }),
);

app.get("/api/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

app.use("/api/leads", leadsRouter);
app.use(
  "/api/inbox",
  (_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  },
  inboxRouter,
);

app.use((_request, response) => {
  response.status(404).json({ error: "Route not found" });
});

app.use((error: unknown, _request: express.Request, response: express.Response) => {
  if (error instanceof SyntaxError && "status" in error && error.status === 400) {
    response.status(400).json({ error: "Request body contains invalid JSON." });
    return;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "entity.too.large"
  ) {
    response.status(413).json({ error: "Request body is too large." });
    return;
  }

  console.error("Unhandled request error", error);
  response.status(500).json({ error: "Internal server error." });
});

export default app;
