import "dotenv/config";

import pool from "../db/pool.js";
import { listLeadsAwaitingAiReview, type NewLead } from "../db/leads.js";
import { reviewAndPersistLead } from "../services/leadReview.js";
import { verifyOpenAiConfiguration } from "../services/openai.js";

const reviewPendingLeads = async (): Promise<void> => {
  verifyOpenAiConfiguration();
  const leads = await listLeadsAwaitingAiReview();
  let completed = 0;
  let failed = 0;

  for (const lead of leads) {
    const input: NewLead = {
      name: lead.name,
      phone: lead.phone,
      email: lead.email,
      company: lead.company,
      industry: lead.industry,
      monthlyRevenue: lead.monthlyRevenue,
      goal: lead.goal,
    };
    const reviewedLead = await reviewAndPersistLead(lead, input);
    if (reviewedLead.aiReviewStatus === "completed") completed += 1;
    else failed += 1;
  }

  console.log(`AI review backfill complete: ${completed} completed, ${failed} failed.`);
};

try {
  await reviewPendingLeads();
} catch (error) {
  console.error("AI review backfill failed", error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
