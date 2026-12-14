import validator from "validator";

import type { NewLead } from "../db/leads.js";

const allowedFields = [
  "name",
  "phone",
  "email",
  "company",
  "industry",
  "monthlyRevenue",
  "goal",
] as const;

export type LeadField = (typeof allowedFields)[number];

export type LeadValidationResult =
  | { success: true; lead: NewLead }
  | { success: false; errors: Partial<Record<LeadField | "body", string>> };

const hasControlCharacters = (value: string, allowLineBreaks: boolean): boolean =>
  allowLineBreaks
    ? /[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F]/u.test(value)
    : /[\u0000-\u001F\u007F-\u009F]/u.test(value);

const readText = (
  body: Record<string, unknown>,
  field: Exclude<LeadField, "monthlyRevenue">,
  minLength: number,
  maxLength: number,
  errors: Partial<Record<LeadField | "body", string>>,
  allowLineBreaks = false,
): string => {
  const rawValue = body[field];

  if (typeof rawValue !== "string") {
    errors[field] = "Must be a string.";
    return "";
  }

  const value = rawValue.trim();
  if (
    value.length < minLength ||
    value.length > maxLength ||
    hasControlCharacters(value, allowLineBreaks)
  ) {
    errors[field] = `Must contain ${minLength}-${maxLength} valid characters.`;
  }

  return value;
};

export const validateLead = (value: unknown): LeadValidationResult => {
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
  const goal = readText(body, "goal", 10, 2_000, errors, true);

  const phoneDigitCount = phone.replace(/\D/gu, "").length;
  if (
    phone.length > 0 &&
    (!/^\+?[\d(). -]+$/u.test(phone) || phoneDigitCount < 7 || phoneDigitCount > 15)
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
