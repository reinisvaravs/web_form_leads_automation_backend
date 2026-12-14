import type { RequestHandler } from "express";

const configuredFrontendUrl = process.env.FRONTEND_URL ?? "http://localhost:5173";
const trustedOrigin = new URL(configuredFrontendUrl).origin;

export const requireTrustedOrigin: RequestHandler = (request, response, next) => {
  if (request.get("origin") !== trustedOrigin) {
    response.status(403).json({ error: "Request origin is not allowed." });
    return;
  }

  next();
};
