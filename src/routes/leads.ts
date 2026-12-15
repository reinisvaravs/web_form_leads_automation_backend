import { Router } from "express";
import { rateLimit } from "express-rate-limit";

import { insertLead } from "../db/leads.js";
import { reviewAndPersistLead } from "../services/leadReview.js";
import {
  addReviewToTelegramMessages,
  sendTelegramLeadNotifications,
} from "../services/telegram.js";
import { validateLead } from "../validation/lead.js";

const router = Router();

const leadSubmissionLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many submissions. Please try again later." },
});

router.post("/", leadSubmissionLimit, async (request, response) => {
  if (!request.is("application/json")) {
    response.status(415).json({ error: "Content-Type must be application/json." });
    return;
  }

  const result = validateLead(request.body);

  if (!result.success) {
    response.status(400).json({
      error: "Invalid lead submission.",
      fields: result.errors,
    });
    return;
  }

  const insertedLead = await insertLead(result.lead);
  const review = reviewAndPersistLead(insertedLead, result.lead);

  let delivery: Awaited<ReturnType<typeof sendTelegramLeadNotifications>> | undefined;
  try {
    delivery = await sendTelegramLeadNotifications(result.lead, insertedLead);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "lead.telegram_notification_failed",
        leadId: insertedLead.id,
        error: error instanceof Error ? error.message : "Unknown Telegram notification error",
      }),
    );
  }

  console.info(
    JSON.stringify({
      event: "lead.created",
      leadId: insertedLead.id,
      createdAt: insertedLead.createdAt.toISOString(),
      telegramDeliveries: delivery?.summary,
    }),
  );

  response.status(201).json({ message: "Lead submitted successfully." });
  const reviewedLead = await review;
  if (delivery) {
    await addReviewToTelegramMessages(result.lead, reviewedLead, delivery.messages);
  }
});

export default router;
