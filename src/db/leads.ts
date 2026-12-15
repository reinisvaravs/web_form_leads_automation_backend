import pool from "./pool.js";

export type NewLead = {
  name: string;
  phone: string;
  email: string;
  company: string;
  industry: string;
  monthlyRevenue: number;
  goal: string;
};

export const leadStatuses = ["new", "called", "meeting_scheduled", "not_relevant"] as const;
export type LeadStatus = (typeof leadStatuses)[number];
export const aiTemperatures = ["cold", "warm", "hot"] as const;
export type AiTemperature = (typeof aiTemperatures)[number];
export const aiReviewStatuses = ["pending", "completed", "failed"] as const;
export type AiReviewStatus = (typeof aiReviewStatuses)[number];

export type AiLeadReview = {
  temperature: AiTemperature;
  reason: string;
  callOpener: string;
};

type LeadRow = {
  id: string;
  name: string;
  phone: string;
  email: string;
  company: string;
  industry: string;
  monthlyRevenue: string;
  goal: string;
  status: LeadStatus;
  aiTemperature: AiTemperature | null;
  aiReason: string | null;
  aiCallOpener: string | null;
  aiReviewStatus: AiReviewStatus;
  aiReviewedAt: Date | null;
  createdAt: Date;
};

export type InboxLead = Omit<LeadRow, "monthlyRevenue"> & {
  monthlyRevenue: number;
};

const mapLeadRow = (lead: LeadRow): InboxLead => ({
  ...lead,
  monthlyRevenue: Number(lead.monthlyRevenue),
});

const inboxLeadColumns = `
  id,
  name,
  phone,
  email,
  company,
  industry,
  monthly_revenue as "monthlyRevenue",
  goal,
  status,
  ai_temperature as "aiTemperature",
  ai_reason as "aiReason",
  ai_call_opener as "aiCallOpener",
  ai_review_status as "aiReviewStatus",
  ai_reviewed_at as "aiReviewedAt",
  created_at as "createdAt"
`;

export const insertLead = async (lead: NewLead): Promise<InboxLead> => {
  const result = await pool.query<LeadRow>(
    `
      insert into private.leads (
        name,
        phone,
        email,
        company,
        industry,
        monthly_revenue,
        goal
      )
      values ($1, $2, $3, $4, $5, $6, $7)
      returning ${inboxLeadColumns}
    `,
    [
      lead.name,
      lead.phone,
      lead.email,
      lead.company,
      lead.industry,
      lead.monthlyRevenue,
      lead.goal,
    ],
  );

  const insertedLead = result.rows[0];
  if (!insertedLead) {
    throw new Error("Database did not return the inserted lead.");
  }

  return mapLeadRow(insertedLead);
};

export const listLeads = async (): Promise<InboxLead[]> => {
  const result = await pool.query<LeadRow>(
    `
      select ${inboxLeadColumns}
      from private.leads
      order by created_at desc, id desc
    `,
  );

  return result.rows.map(mapLeadRow);
};

export const listLeadsAwaitingAiReview = async (): Promise<InboxLead[]> => {
  const result = await pool.query<LeadRow>(
    `
      select ${inboxLeadColumns}
      from private.leads
      where ai_review_status in ('pending', 'failed')
      order by created_at asc, id asc
    `,
  );

  return result.rows.map(mapLeadRow);
};

export const updateLeadStatus = async (
  leadId: string,
  status: LeadStatus,
): Promise<InboxLead | null> => {
  const result = await pool.query<LeadRow>(
    `
      update private.leads
      set status = $1
      where id = $2
      returning ${inboxLeadColumns}
    `,
    [status, leadId],
  );

  const updatedLead = result.rows[0];
  return updatedLead ? mapLeadRow(updatedLead) : null;
};

export const updateLead = async (leadId: string, lead: NewLead): Promise<InboxLead | null> => {
  const result = await pool.query<LeadRow>(
    `
      update private.leads
      set
        name = $1,
        phone = $2,
        email = $3,
        company = $4,
        industry = $5,
        monthly_revenue = $6,
        goal = $7,
        ai_temperature = null,
        ai_reason = null,
        ai_call_opener = null,
        ai_review_status = 'pending',
        ai_reviewed_at = null,
        ai_review_error = null
      where id = $8
      returning ${inboxLeadColumns}
    `,
    [
      lead.name,
      lead.phone,
      lead.email,
      lead.company,
      lead.industry,
      lead.monthlyRevenue,
      lead.goal,
      leadId,
    ],
  );

  const updatedLead = result.rows[0];
  return updatedLead ? mapLeadRow(updatedLead) : null;
};

export const saveAiLeadReview = async (
  leadId: string,
  review: AiLeadReview,
): Promise<InboxLead | null> => {
  const result = await pool.query<LeadRow>(
    `
      update private.leads
      set
        ai_temperature = $1,
        ai_reason = $2,
        ai_call_opener = $3,
        ai_review_status = 'completed',
        ai_reviewed_at = now(),
        ai_review_error = null
      where id = $4
      returning ${inboxLeadColumns}
    `,
    [review.temperature, review.reason, review.callOpener, leadId],
  );

  const updatedLead = result.rows[0];
  return updatedLead ? mapLeadRow(updatedLead) : null;
};

export const markAiLeadReviewFailed = async (
  leadId: string,
  errorMessage: string,
): Promise<InboxLead | null> => {
  const result = await pool.query<LeadRow>(
    `
      update private.leads
      set
        ai_temperature = null,
        ai_reason = null,
        ai_call_opener = null,
        ai_review_status = 'failed',
        ai_reviewed_at = null,
        ai_review_error = $1
      where id = $2
      returning ${inboxLeadColumns}
    `,
    [errorMessage.slice(0, 1000), leadId],
  );

  const updatedLead = result.rows[0];
  return updatedLead ? mapLeadRow(updatedLead) : null;
};

export const deleteLead = async (leadId: string): Promise<boolean> => {
  const result = await pool.query(
    `
      delete from private.leads
      where id = $1
    `,
    [leadId],
  );

  return (result.rowCount ?? 0) > 0;
};
