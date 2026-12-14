import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";

import leadsRouter from "./routes/leads.js";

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
  }),
);
app.use(express.json({ limit: "100kb" }));

app.get("/api/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

app.use("/api/leads", leadsRouter);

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
