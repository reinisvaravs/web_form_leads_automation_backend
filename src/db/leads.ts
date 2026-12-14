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

type InsertedLeadRow = {
  id: string;
  createdAt: Date;
};

export type InsertedLead = {
  id: string;
  createdAt: Date;
};

export const insertLead = async (lead: NewLead): Promise<InsertedLead> => {
  const result = await pool.query<InsertedLeadRow>(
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
      returning id, created_at as "createdAt"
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

  return insertedLead;
};
