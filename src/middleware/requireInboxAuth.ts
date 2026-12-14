import type { RequestHandler } from "express";

export const requireInboxAuth: RequestHandler = (request, response, next) => {
  if (request.session.inboxAuthenticated !== true) {
    response.status(401).json({ error: "Inbox authentication required." });
    return;
  }

  next();
};
