import { createHmac, timingSafeEqual } from "node:crypto";

import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import { leadStatuses, listLeads, updateLeadStatus, type LeadStatus } from "../db/leads.js";
import { requireInboxAuth } from "../middleware/requireInboxAuth.js";
import { requireTrustedOrigin } from "../middleware/requireTrustedOrigin.js";

const router = Router();

const inboxPin = process.env.INBOX_PIN;
if (!inboxPin || !/^\d{6}$/u.test(inboxPin)) {
  throw new Error("INBOX_PIN must contain exactly six digits.");
}

const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret || sessionSecret.length < 32) {
  throw new Error("SESSION_SECRET must contain at least 32 characters.");
}

const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: "Too many PIN attempts. Please try again later." },
});

const digestPin = (pin: string): Buffer => createHmac("sha256", sessionSecret).update(pin).digest();

const expectedPinDigest = digestPin(inboxPin);

const regenerateSession = (request: Express.Request): Promise<void> =>
  new Promise((resolve, reject) => {
    request.session.regenerate((error) => {
      if (error) reject(error);
      else resolve();
    });
  });

const saveSession = (request: Express.Request): Promise<void> =>
  new Promise((resolve, reject) => {
    request.session.save((error) => {
      if (error) reject(error);
      else resolve();
    });
  });

const destroySession = (request: Express.Request): Promise<void> =>
  new Promise((resolve, reject) => {
    request.session.destroy((error) => {
      if (error) reject(error);
      else resolve();
    });
  });

router.post("/login", requireTrustedOrigin, loginLimit, async (request, response) => {
  if (!request.is("application/json")) {
    response.status(415).json({ error: "Content-Type must be application/json." });
    return;
  }

  const body = request.body as unknown;
  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body) ||
    Object.keys(body).length !== 1 ||
    !("pin" in body) ||
    typeof body.pin !== "string" ||
    !/^\d{6}$/u.test(body.pin)
  ) {
    response.status(400).json({ error: "PIN must contain exactly six digits." });
    return;
  }

  if (!timingSafeEqual(digestPin(body.pin), expectedPinDigest)) {
    response.status(401).json({ error: "Incorrect PIN." });
    return;
  }

  await regenerateSession(request);
  request.session.inboxAuthenticated = true;
  await saveSession(request);

  response.status(200).json({ message: "Inbox unlocked." });
});

router.get("/session", (request, response) => {
  response.status(200).json({ authenticated: request.session.inboxAuthenticated === true });
});

router.post("/logout", requireTrustedOrigin, requireInboxAuth, async (request, response) => {
  await destroySession(request);
  response.clearCookie("lead-inbox.sid", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
  });
  response.status(204).send();
});

router.get("/leads", requireInboxAuth, async (_request, response) => {
  const leads = await listLeads();
  response.status(200).json({ leads });
});

router.patch(
  "/leads/:leadId/status",
  requireTrustedOrigin,
  requireInboxAuth,
  async (request, response) => {
    const { leadId } = request.params;
    if (!leadId || !/^[1-9]\d{0,18}$/u.test(leadId)) {
      response.status(400).json({ error: "Lead ID must be a positive integer." });
      return;
    }

    const body = request.body as unknown;
    if (
      typeof body !== "object" ||
      body === null ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !("status" in body) ||
      typeof body.status !== "string" ||
      !leadStatuses.includes(body.status as LeadStatus)
    ) {
      response.status(400).json({
        error: `Status must be one of: ${leadStatuses.join(", ")}.`,
      });
      return;
    }

    const lead = await updateLeadStatus(leadId, body.status as LeadStatus);
    if (!lead) {
      response.status(404).json({ error: "Lead not found." });
      return;
    }

    response.status(200).json({ lead });
  },
);

export default router;
