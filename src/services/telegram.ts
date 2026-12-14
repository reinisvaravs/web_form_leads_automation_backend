import type { InsertedLead, NewLead } from "../db/leads.js";

const TELEGRAM_API_URL = "https://api.telegram.org";
const TELEGRAM_TIMEOUT_MS = 5_000;

type TelegramResponse = {
  ok: boolean;
  description?: string;
};

const requireTelegramConfig = (): { botToken: string; chatId: string } => {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();

  if (!botToken || !chatId) {
    throw new Error("TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be configured.");
  }

  return { botToken, chatId };
};

const formatRevenue = (monthlyRevenue: number): string =>
  new Intl.NumberFormat("lv-LV", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(monthlyRevenue);

export const buildTelegramLeadMessage = (lead: NewLead, insertedLead: InsertedLead): string => {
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

export const sendTelegramLeadNotification = async (
  lead: NewLead,
  insertedLead: InsertedLead,
): Promise<void> => {
  const { botToken, chatId } = requireTelegramConfig();
  const response = await fetch(`${TELEGRAM_API_URL}/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: buildTelegramLeadMessage(lead, insertedLead),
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
};
