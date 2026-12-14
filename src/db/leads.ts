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

export type InsertedLead = {
  id: string;
  createdAt: Date;
};

export const leadStatuses = ["new", "called", "meeting_scheduled", "not_relevant"] as const;
export type LeadStatus = (typeof leadStatuses)[number];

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
        goal = $7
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
