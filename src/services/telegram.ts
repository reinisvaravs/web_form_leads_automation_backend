import type { InboxLead, NewLead } from "../db/leads.js";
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

export const buildTelegramLeadMessage = (lead: NewLead, insertedLead: SavedLead): string => {
  const frontendUrl = process.env.FRONTEND_URL ?? "http://localhost:5173";
  const inboxUrl = new URL("/inbox", frontendUrl).toString();

  return [
    "🔔 Jauns līds",
    "",
    `Vārds: ${lead.name}`,
    `Uzņēmums: ${lead.company}`,
    `Nozare: ${lead.industry}`,
    `Mēneša apgrozījums: ${formatRevenue(lead.monthlyRevenue)}`,
    `Tālrunis: ${lead.phone}`,
    `E-pasts: ${lead.email}`,
    `Mērķis: ${lead.goal}`,
    "",
    `Saņemts: ${insertedLead.createdAt.toLocaleString("lv-LV", { timeZone: "Europe/Riga" })}`,
    `Inbox: ${inboxUrl}`,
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
): Promise<string> => {
  const response = await fetch(`${TELEGRAM_API_URL}/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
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

  return String(messageId);
};

const deliverToTelegramChat = async (
  botToken: string,
  chatId: string,
  lead: NewLead,
  insertedLead: SavedLead,
): Promise<"sent" | "failed"> => {
  const deliveryId = await createNotificationDelivery(insertedLead.id, "telegram", chatId);

  try {
    const messageId = await sendTelegramMessage(
      botToken,
      chatId,
      buildTelegramLeadMessage(lead, insertedLead),
    );
    await markNotificationDeliverySent(deliveryId, messageId);
    return "sent";
  } catch (error) {
    await markNotificationDeliveryFailed(deliveryId, getErrorMessage(error));
    return "failed";
  }
};

export const sendTelegramLeadNotifications = async (
  lead: NewLead,
  insertedLead: SavedLead,
): Promise<TelegramDeliverySummary> => {
  const { botToken, developerChatIds } = requireTelegramConfig();
  const editableChatIds = await listEnabledTelegramDestinationValues();
  const chatIds = [...new Set([...developerChatIds, ...editableChatIds])];
  const results = await Promise.allSettled(
    chatIds.map((chatId) => deliverToTelegramChat(botToken, chatId, lead, insertedLead)),
  );

  return results.reduce<TelegramDeliverySummary>(
    (summary, result) => {
      if (result.status === "rejected") {
        summary.trackingFailed += 1;
      } else {
        summary[result.value] += 1;
      }

      return summary;
    },
    { sent: 0, failed: 0, trackingFailed: 0 },
  );
};
