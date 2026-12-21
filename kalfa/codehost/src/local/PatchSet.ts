/**
 * A patch set: one newest commit of a change request, numbered in the order the host recorded it.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { Schema } from "effect";

/**
 * Schema for the number of a patch set within its change request: 1 when it opened, one more for each one after.
 *
 * @category models
 */
export const PatchSetNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/PatchSetNumber"),
);

export type PatchSetNumber = typeof PatchSetNumber.Type;

/**
 * One newest commit of a change request, numbered in the order the host recorded it. The last is the current patch set.
 *
 * @category models
 */
export class PatchSet extends Schema.Class<PatchSet, { readonly brand: unique symbol }>(
  "@kalfa/codehost/PatchSet",
)({
  number: PatchSetNumber,
  commit: CommitId,
}) {}
