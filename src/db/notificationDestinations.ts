import pool from "./pool.js";

const TELEGRAM_CHANNEL = "telegram";

type NotificationDestinationRow = {
  id: string;
  channel: "telegram";
  destination: string;
  label: string | null;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type NotificationDestination = NotificationDestinationRow;

const destinationColumns = `
  id,
  channel,
  destination,
  label,
  enabled,
  created_at as "createdAt",
  updated_at as "updatedAt"
`;

export const listTelegramDestinations = async (): Promise<NotificationDestination[]> => {
  const result = await pool.query<NotificationDestinationRow>(
    `
      select ${destinationColumns}
      from private.notification_destinations
      where channel = $1
      order by created_at asc, id asc
    `,
    [TELEGRAM_CHANNEL],
  );

  return result.rows;
};

export const listEnabledTelegramDestinationValues = async (): Promise<string[]> => {
  const result = await pool.query<{ destination: string }>(
    `
      select destination
      from private.notification_destinations
      where channel = $1 and enabled = true
      order by created_at asc, id asc
    `,
    [TELEGRAM_CHANNEL],
  );

  return result.rows.map(({ destination }) => destination);
};

export const createTelegramDestination = async (
  destination: string,
  label: string | null,
): Promise<NotificationDestination> => {
  const result = await pool.query<NotificationDestinationRow>(
    `
      insert into private.notification_destinations (
        channel,
        destination,
        label
      )
      values ($1, $2, $3)
      on conflict (channel, destination)
      do update set
        label = excluded.label,
        enabled = true,
        updated_at = now()
      returning ${destinationColumns}
    `,
    [TELEGRAM_CHANNEL, destination, label],
  );

  const createdDestination = result.rows[0];
  if (!createdDestination) {
    throw new Error("Database did not return the notification destination.");
  }

  return createdDestination;
};

export const setTelegramDestinationEnabled = async (
  destinationId: string,
  enabled: boolean,
): Promise<NotificationDestination | null> => {
  const result = await pool.query<NotificationDestinationRow>(
    `
      update private.notification_destinations
      set enabled = $1, updated_at = now()
      where id = $2 and channel = $3
      returning ${destinationColumns}
    `,
    [enabled, destinationId, TELEGRAM_CHANNEL],
  );

  return result.rows[0] ?? null;
};

export const deleteTelegramDestination = async (destinationId: string): Promise<boolean> => {
  const result = await pool.query(
    `
      delete from private.notification_destinations
      where id = $1 and channel = $2
    `,
    [destinationId, TELEGRAM_CHANNEL],
  );

  return (result.rowCount ?? 0) > 0;
};
