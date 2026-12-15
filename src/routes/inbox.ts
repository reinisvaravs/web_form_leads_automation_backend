import { createHmac, timingSafeEqual } from "node:crypto";

import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import {
  deleteLead,
  insertLead,
  leadStatuses,
  listLeads,
  updateLead,
  updateLeadStatus,
  type LeadStatus,
} from "../db/leads.js";
import {
  createTelegramDestination,
  deleteTelegramDestination,
  listTelegramDestinations,
  setTelegramDestinationEnabled,
} from "../db/notificationDestinations.js";
import { requireInboxAuth } from "../middleware/requireInboxAuth.js";
import { requireTrustedOrigin } from "../middleware/requireTrustedOrigin.js";
import { reviewAndPersistLead } from "../services/leadReview.js";
import { getTelegramBotProfile } from "../services/telegram.js";
import { validateLead } from "../validation/lead.js";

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

const destinationMutationLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many destination changes. Please try again later." },
});

const telegramProfileLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many Telegram profile requests. Please try again later." },
});

const leadMutationLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many lead changes. Please try again later." },
});

const aiReviewMutationLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many AI lead reviews. Please try again later." },
});

const telegramDestinationPattern = /^(?:-?\d{1,20}|@[A-Za-z0-9_]{1,64})$/u;
const positiveIdPattern = /^[1-9]\d{0,18}$/u;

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

router.post(
  "/leads",
  requireTrustedOrigin,
  requireInboxAuth,
  leadMutationLimit,
  aiReviewMutationLimit,
  async (request, response) => {
    if (!request.is("application/json")) {
      response.status(415).json({ error: "Content-Type must be application/json." });
      return;
    }

    const result = validateLead(request.body);
    if (!result.success) {
      response.status(400).json({ error: "Invalid lead.", fields: result.errors });
      return;
    }

    const insertedLead = await insertLead(result.lead);
    const lead = await reviewAndPersistLead(insertedLead, result.lead);
    console.info(JSON.stringify({ event: "lead.manually_created", leadId: lead.id }));
    response.status(201).json({ lead });
  },
);

router.put(
  "/leads/:leadId",
  requireTrustedOrigin,
  requireInboxAuth,
  leadMutationLimit,
  aiReviewMutationLimit,
  async (request, response) => {
    const { leadId } = request.params;
    if (!leadId || !positiveIdPattern.test(leadId)) {
      response.status(400).json({ error: "Lead ID must be a positive integer." });
      return;
    }

    if (!request.is("application/json")) {
      response.status(415).json({ error: "Content-Type must be application/json." });
      return;
    }

    const result = validateLead(request.body);
    if (!result.success) {
      response.status(400).json({ error: "Invalid lead.", fields: result.errors });
      return;
    }

    const updatedLead = await updateLead(leadId, result.lead);
    if (!updatedLead) {
      response.status(404).json({ error: "Lead not found." });
      return;
    }

    const lead = await reviewAndPersistLead(updatedLead, result.lead);

    console.info(JSON.stringify({ event: "lead.updated", leadId }));
    response.status(200).json({ lead });
  },
);

router.delete(
  "/leads/:leadId",
  requireTrustedOrigin,
  requireInboxAuth,
  leadMutationLimit,
  async (request, response) => {
    const { leadId } = request.params;
    if (!leadId || !positiveIdPattern.test(leadId)) {
      response.status(400).json({ error: "Lead ID must be a positive integer." });
      return;
    }

    if (!(await deleteLead(leadId))) {
      response.status(404).json({ error: "Lead not found." });
      return;
    }

    console.info(JSON.stringify({ event: "lead.deleted", leadId }));
    response.status(204).send();
  },
);

router.get("/notification-destinations", requireInboxAuth, async (_request, response) => {
  const destinations = await listTelegramDestinations();
  response.status(200).json({ destinations });
});

router.get("/telegram-bot", requireInboxAuth, telegramProfileLimit, async (_request, response) => {
  const bot = await getTelegramBotProfile();
  response.status(200).json({ bot });
});

router.post(
  "/notification-destinations",
  requireTrustedOrigin,
  requireInboxAuth,
  destinationMutationLimit,
  async (request, response) => {
    if (!request.is("application/json")) {
      response.status(415).json({ error: "Content-Type must be application/json." });
      return;
    }

    const body = request.body as unknown;
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      response.status(400).json({ error: "Request body must be a JSON object." });
      return;
    }

    const fields = Object.keys(body);
    if (
      fields.some((field) => field !== "destination" && field !== "label") ||
      !("destination" in body) ||
      typeof body.destination !== "string"
    ) {
      response.status(400).json({ error: "A valid Telegram destination is required." });
      return;
    }

    const destination = body.destination.trim();
    if (!telegramDestinationPattern.test(destination)) {
      response.status(400).json({
        error: "Destination must be a numeric Telegram chat ID or an @channel username.",
      });
      return;
    }

    let label: string | null = null;
    if ("label" in body && body.label !== null && body.label !== undefined) {
      if (typeof body.label !== "string") {
        response.status(400).json({ error: "Label must be text." });
        return;
      }

      label = body.label.trim() || null;
      if (label && label.length > 80) {
        response.status(400).json({ error: "Label must not exceed 80 characters." });
        return;
      }
    }

    const createdDestination = await createTelegramDestination(destination, label);
    response.status(201).json({ destination: createdDestination });
  },
);

router.patch(
  "/notification-destinations/:destinationId",
  requireTrustedOrigin,
  requireInboxAuth,
  destinationMutationLimit,
  async (request, response) => {
    const { destinationId } = request.params;
    if (!destinationId || !positiveIdPattern.test(destinationId)) {
      response.status(400).json({ error: "Destination ID must be a positive integer." });
      return;
    }

    const body = request.body as unknown;
    if (
      typeof body !== "object" ||
      body === null ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !("enabled" in body) ||
      typeof body.enabled !== "boolean"
    ) {
      response.status(400).json({ error: "Enabled must be a boolean." });
      return;
    }

    const updatedDestination = await setTelegramDestinationEnabled(destinationId, body.enabled);
    if (!updatedDestination) {
      response.status(404).json({ error: "Notification destination not found." });
      return;
    }

    response.status(200).json({ destination: updatedDestination });
  },
);

router.delete(
  "/notification-destinations/:destinationId",
  requireTrustedOrigin,
  requireInboxAuth,
  destinationMutationLimit,
  async (request, response) => {
    const { destinationId } = request.params;
    if (!destinationId || !positiveIdPattern.test(destinationId)) {
      response.status(400).json({ error: "Destination ID must be a positive integer." });
      return;
    }

    if (!(await deleteTelegramDestination(destinationId))) {
      response.status(404).json({ error: "Notification destination not found." });
      return;
    }

    response.status(204).send();
  },
);

router.patch(
  "/leads/:leadId/status",
  requireTrustedOrigin,
  requireInboxAuth,
  async (request, response) => {
    const { leadId } = request.params;
    if (!leadId || !positiveIdPattern.test(leadId)) {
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
