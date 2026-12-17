import { CommitId } from "@kalfa/git/CommitId";
import { Schema } from "effect";

import { HostAccount } from "./HostAccount.ts";

const fields = {
  reviewer: HostAccount,
  commit: CommitId,
};

/** An account approves the change request at the commit it reviewed. */
export class Approve extends Schema.TaggedClass<Approve, { readonly brand: unique symbol }>()(
  "Approve",
  fields,
) {}

/** An account asks for changes at the commit it reviewed. */
export class AskForChanges extends Schema.TaggedClass<
  AskForChanges,
  { readonly brand: unique symbol }
>()("AskForChanges", fields) {}

/** An answered review, not a note or a dismissed answer. */
export const Review = Schema.Union([Approve, AskForChanges]).pipe(Schema.toTaggedUnion("_tag"));

export type Review = typeof Review.Type;

/** All surviving answers on one change request, oldest to newest as ordered by the host. */
export class ReviewList extends Schema.Class<ReviewList, { readonly brand: unique symbol }>(
  "@kalfa/codehost/ReviewList",
)({
  reviews: Schema.Array(Review),
}) {
  /** The last surviving answer per numeric reviewer id, in numeric id order. */
  newestPerReviewer(): ReadonlyArray<Review> {
    const newest = new Map<HostAccount["id"], Review>();
    for (const review of this.reviews) {
      newest.set(review.reviewer.id, review);
    }

    return [...newest.values()].toSorted((a, b) => a.reviewer.id - b.reviewer.id);
  }
}
