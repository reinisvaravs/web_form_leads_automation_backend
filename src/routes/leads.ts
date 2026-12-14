import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import validator from "validator";

import { insertLead, type NewLead } from "../db/leads.js";
import { sendTelegramLeadNotifications } from "../services/telegram.js";

const router = Router();

const leadSubmissionLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many submissions. Please try again later." },
});

const allowedFields = [
  "name",
  "phone",
  "email",
  "company",
  "industry",
  "monthlyRevenue",
  "goal",
] as const;

type LeadField = (typeof allowedFields)[number];

type ValidationResult =
  | { success: true; lead: NewLead }
  | { success: false; errors: Partial<Record<LeadField | "body", string>> };

const hasControlCharacters = (value: string): boolean =>
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(value);

const readText = (
  body: Record<string, unknown>,
  field: Exclude<LeadField, "monthlyRevenue">,
  minLength: number,
  maxLength: number,
  errors: Partial<Record<LeadField | "body", string>>,
): string => {
  const rawValue = body[field];

  if (typeof rawValue !== "string") {
    errors[field] = "Must be a string.";
    return "";
  }

  const value = rawValue.trim();

  if (value.length < minLength || value.length > maxLength || hasControlCharacters(value)) {
    errors[field] = `Must contain ${minLength}-${maxLength} valid characters.`;
  }

  return value;
};

const validateLead = (value: unknown): ValidationResult => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { success: false, errors: { body: "Request body must be a JSON object." } };
  }

  const body = value as Record<string, unknown>;
  const errors: Partial<Record<LeadField | "body", string>> = {};
  const unknownFields = Object.keys(body).filter(
    (field) => !allowedFields.includes(field as LeadField),
  );

  if (unknownFields.length > 0) {
    errors.body = `Unknown fields: ${unknownFields.join(", ")}.`;
  }

  const name = readText(body, "name", 2, 100, errors);
  const phone = readText(body, "phone", 7, 30, errors);
  const email = readText(body, "email", 3, 254, errors).toLowerCase();
  const company = readText(body, "company", 2, 120, errors);
  const industry = readText(body, "industry", 2, 100, errors);
  const goal = readText(body, "goal", 10, 2_000, errors);

  const phoneDigitCount = phone.replace(/\D/gu, "").length;
  if (
    phone.length > 0 &&
    (!/^[+()\d.\s-]+$/u.test(phone) || phoneDigitCount < 7 || phoneDigitCount > 15)
  ) {
    errors.phone = "Must be a valid phone number.";
  }

  if (email.length > 0 && !validator.isEmail(email)) {
    errors.email = "Must be a valid email address.";
  }

  const monthlyRevenue = body.monthlyRevenue;
  if (
    typeof monthlyRevenue !== "number" ||
    !Number.isFinite(monthlyRevenue) ||
    monthlyRevenue < 0 ||
    monthlyRevenue > 1_000_000_000_000
  ) {
    errors.monthlyRevenue = "Must be a number between 0 and 1,000,000,000,000.";
  }

  if (Object.keys(errors).length > 0) {
    return { success: false, errors };
  }

  return {
    success: true,
    lead: {
      name,
      phone,
      email,
      company,
      industry,
      monthlyRevenue: monthlyRevenue as number,
      goal,
    },
  };
};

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

  let telegramDeliveries = { sent: 0, failed: 0, trackingFailed: 0 };
  try {
    telegramDeliveries = await sendTelegramLeadNotifications(result.lead, insertedLead);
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
      telegramDeliveries,
    }),
  );

  response.status(201).json({ message: "Lead submitted successfully." });
});

export default router;
