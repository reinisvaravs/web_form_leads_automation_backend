import pool from "./pool.js";

export type NotificationDeliveryStatus = "pending" | "sent" | "failed";

type DeliveryRow = {
  id: string;
};

export const createNotificationDelivery = async (
  leadId: string,
  channel: string,
  destination: string,
): Promise<string> => {
  const result = await pool.query<DeliveryRow>(
    `
      insert into private.notification_deliveries (
        lead_id,
        channel,
        destination
      )
      values ($1, $2, $3)
      on conflict (lead_id, channel, destination)
      do update set
        status = 'pending',
        provider_message_id = null,
        error_message = null,
        updated_at = now(),
        sent_at = null
      returning id
    `,
    [leadId, channel, destination],
  );

  const delivery = result.rows[0];
  if (!delivery) {
    throw new Error("Database did not return the notification delivery.");
  }

  return delivery.id;
};

export const markNotificationDeliverySent = async (
  deliveryId: string,
  providerMessageId: string,
): Promise<void> => {
  await pool.query(
    `
      update private.notification_deliveries
      set
        status = 'sent',
        provider_message_id = $1,
        error_message = null,
        updated_at = now(),
        sent_at = now()
      where id = $2
    `,
    [providerMessageId, deliveryId],
  );
};

export const markNotificationDeliveryFailed = async (
  deliveryId: string,
  errorMessage: string,
): Promise<void> => {
  await pool.query(
    `
      update private.notification_deliveries
      set
        status = 'failed',
        provider_message_id = null,
        error_message = $1,
        updated_at = now(),
        sent_at = null
      where id = $2
    `,
    [errorMessage.slice(0, 1000), deliveryId],
  );
};
