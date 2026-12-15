import {
  markAiLeadReviewFailed,
  saveAiLeadReview,
  type InboxLead,
  type NewLead,
} from "../db/leads.js";
import { reviewLeadWithOpenAi } from "./openai.js";

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : "Unknown AI lead review error";

export const reviewAndPersistLead = async (lead: InboxLead, input: NewLead): Promise<InboxLead> => {
  try {
    const review = await reviewLeadWithOpenAi(input);
    const reviewedLead = await saveAiLeadReview(lead.id, review);
    if (!reviewedLead) throw new Error("Lead no longer exists while saving its AI review.");

    console.info(
      JSON.stringify({
        event: "lead.ai_review_completed",
        leadId: lead.id,
        temperature: review.temperature,
      }),
    );
    return reviewedLead;
  } catch (error) {
    const message = errorMessage(error);
    console.error(
      JSON.stringify({
        event: "lead.ai_review_failed",
        leadId: lead.id,
        error: message,
      }),
    );

    try {
      return (await markAiLeadReviewFailed(lead.id, message)) ?? lead;
    } catch (persistenceError) {
      console.error(
        JSON.stringify({
          event: "lead.ai_review_failure_persistence_failed",
          leadId: lead.id,
          error: errorMessage(persistenceError),
        }),
      );
      return lead;
    }
  }
};
