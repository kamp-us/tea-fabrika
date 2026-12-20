import type { LandQuery$data } from "./src/__generated__/LandQuery.graphql.ts";
import type {
  Review_ticket$data,
  Review_ticket$key,
} from "./src/__generated__/Review_ticket.graphql.ts";

export function land(
  ticket: NonNullable<LandQuery$data["ticket"]>,
  pass: (key: Review_ticket$key) => void,
) {
  pass(ticket);
  // @ts-expect-error The parent spread the child's fragment. It cannot read the child's field.
  void ticket.review;
  return ticket.title;
}
export const showReview = (data: Review_ticket$data) => data.review?.decision;
