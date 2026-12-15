import type { AiLeadReview, InboxLead, NewLead } from "../db/leads.js";
import { listEnabledTelegramDestinationValues } from "../db/notificationDestinations.js";
import {
  createNotificationDelivery,
  markNotificationDeliveryFailed,
  markNotificationDeliverySent,
} from "../db/notificationDeliveries.js";

const TELEGRAM_API_URL = "https://api.telegram.org";
const TELEGRAM_TIMEOUT_MS = 5_000;

type TelegramResponse = {
  ok: boolean;
  description?: string;
  result?: {
    id?: number;
    first_name?: string;
    username?: string;
    message_id?: number;
  };
};

type TelegramConfig = {
  botToken: string;
  developerChatIds: string[];
};

export type TelegramDeliverySummary = {
  sent: number;
  failed: number;
  trackingFailed: number;
};

export type TelegramBotProfile = {
  username: string;
  displayName: string;
};

const requireTelegramConfig = (): TelegramConfig => {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const configuredDeveloperChatIds = [
    process.env.TELEGRAM_DEV_CHAT_ID,
    process.env.TELEGRAM_CHAT_IDS,
    process.env.TELEGRAM_CHAT_ID,
  ]
    .filter((value): value is string => Boolean(value))
    .join(",");
  const developerChatIds = [
    ...new Set(configuredDeveloperChatIds.split(",").map((chatId) => chatId.trim())),
  ].filter(Boolean);

  if (!botToken || developerChatIds.length === 0) {
    throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_DEV_CHAT_ID are required.");
  }

  return { botToken, developerChatIds };
};

const formatRevenue = (monthlyRevenue: number): string =>
  new Intl.NumberFormat("lv-LV", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(monthlyRevenue);

type SavedLead = Pick<InboxLead, "id" | "createdAt">;
type SentMessage = { chatId: string; messageId: number };

const temperatureLabels = { cold: "🔵 Auksts", warm: "🟠 Silts", hot: "🔴 Karsts" } as const;

const escapeTelegramHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const buildTelegramLeadMessage = (
  lead: NewLead,
  insertedLead: SavedLead,
  review?: AiLeadReview,
): string => {
  const frontendUrl = process.env.FRONTEND_URL ?? "http://localhost:5173";
  const inboxUrl = new URL("/inbox", frontendUrl).toString();
  const receivedAt = insertedLead.createdAt.toLocaleString("lv-LV", { timeZone: "Europe/Riga" });
  const aiSection = review
    ? [
        `<b>AI vērtējums · ${temperatureLabels[review.temperature]}</b>`,
        escapeTelegramHtml(review.reason),
        `<b>Sarunas sākums</b> · ${escapeTelegramHtml(review.callOpener)}`,
        "",
      ]
    : [];

  return [
    "<b>🔔 Jauns līds</b>",
    `<b>${escapeTelegramHtml(lead.name)}</b> · ${escapeTelegramHtml(lead.company)}`,
    "",
    ...aiSection,
    "<b>Kontakti</b>",
    escapeTelegramHtml(lead.phone),
    escapeTelegramHtml(lead.email),
    "",
    `<b>Nozare</b> · ${escapeTelegramHtml(lead.industry)}`,
    `<b>Mēneša apgrozījums</b> · ${escapeTelegramHtml(formatRevenue(lead.monthlyRevenue))}`,
    "",
    "<b>Mērķis</b>",
    escapeTelegramHtml(lead.goal),
    "",
    `<i>Saņemts ${escapeTelegramHtml(receivedAt)}</i>`,
    `<a href="${escapeTelegramHtml(inboxUrl)}">Atvērt līdu iesūtni →</a>`,
  ].join("\n");
};

export const verifyTelegramConfiguration = (): void => {
  requireTelegramConfig();
};

export const getTelegramBotProfile = async (): Promise<TelegramBotProfile> => {
  const { botToken } = requireTelegramConfig();
  const response = await fetch(`${TELEGRAM_API_URL}/bot${botToken}/getMe`, {
    signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
  });

  let result: TelegramResponse | undefined;
  try {
    result = (await response.json()) as TelegramResponse;
  } catch {
    // The status code below is enough to diagnose a non-JSON Telegram response.
  }

  const username = result?.result?.username;
  const displayName = result?.result?.first_name;
  if (!response.ok || !result?.ok || !username || !displayName) {
    const detail = result?.description ? `: ${result.description}` : "";
    throw new Error(`Telegram API rejected the bot profile request (${response.status})${detail}`);
  }

  return { username, displayName };
};

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "Unknown Telegram notification error";

const sendTelegramMessage = async (
  botToken: string,
  chatId: string,
  text: string,
  existingMessageId?: number,
): Promise<number> => {
  const method = existingMessageId === undefined ? "sendMessage" : "editMessageText";
  const response = await fetch(`${TELEGRAM_API_URL}/bot${botToken}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: existingMessageId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    }),
    signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
  });

  let result: TelegramResponse | undefined;
  try {
    result = (await response.json()) as TelegramResponse;
  } catch {
    // The status code below is enough to diagnose a non-JSON Telegram response.
  }

  if (!response.ok || !result?.ok) {
    const detail = result?.description ? `: ${result.description}` : "";
    throw new Error(`Telegram API rejected the notification (${response.status})${detail}`);
  }

  const messageId = result.result?.message_id;
  if (typeof messageId !== "number") {
    throw new Error("Telegram API response did not contain a message ID.");
  }

  return messageId;
};

const deliverToTelegramChat = async (
  botToken: string,
  chatId: string,
  lead: NewLead,
  insertedLead: SavedLead,
): Promise<SentMessage | null> => {
  const deliveryId = await createNotificationDelivery(insertedLead.id, "telegram", chatId);

  try {
    const messageId = await sendTelegramMessage(
      botToken,
      chatId,
      buildTelegramLeadMessage(lead, insertedLead),
    );
    await markNotificationDeliverySent(deliveryId, String(messageId));
    return { chatId, messageId };
  } catch (error) {
    await markNotificationDeliveryFailed(deliveryId, getErrorMessage(error));
    return null;
  }
};

export const sendTelegramLeadNotifications = async (
  lead: NewLead,
  insertedLead: SavedLead,
): Promise<{ summary: TelegramDeliverySummary; messages: SentMessage[] }> => {
  const { botToken, developerChatIds } = requireTelegramConfig();
  const editableChatIds = await listEnabledTelegramDestinationValues();
  const chatIds = [...new Set([...developerChatIds, ...editableChatIds])];
  const results = await Promise.allSettled(
    chatIds.map((chatId) => deliverToTelegramChat(botToken, chatId, lead, insertedLead)),
  );

  const summary: TelegramDeliverySummary = { sent: 0, failed: 0, trackingFailed: 0 };
  const messages: SentMessage[] = [];
  for (const result of results) {
    if (result.status === "rejected") {
      summary.trackingFailed += 1;
    } else if (result.value) {
      summary.sent += 1;
      messages.push(result.value);
    } else {
      summary.failed += 1;
    }
  }
  return { summary, messages };
};

export const addReviewToTelegramMessages = async (
  lead: NewLead,
  reviewedLead: InboxLead,
  messages: SentMessage[],
): Promise<void> => {
  const { aiReviewStatus, aiTemperature, aiReason, aiCallOpener } = reviewedLead;
  if (
    messages.length === 0 ||
    aiReviewStatus !== "completed" ||
    !aiTemperature ||
    !aiReason ||
    !aiCallOpener
  ) {
    return;
  }

  const { botToken } = requireTelegramConfig();
  const text = buildTelegramLeadMessage(lead, reviewedLead, {
    temperature: aiTemperature,
    reason: aiReason,
    callOpener: aiCallOpener,
  });

  const results = await Promise.allSettled(
    messages.map(({ chatId, messageId }) => sendTelegramMessage(botToken, chatId, text, messageId)),
  );
  const failed = results.filter(({ status }) => status === "rejected").length;
  if (failed > 0) {
    console.error(
      JSON.stringify({
        event: "lead.telegram_review_edit_failed",
        leadId: reviewedLead.id,
        failed,
      }),
    );
  }
};
