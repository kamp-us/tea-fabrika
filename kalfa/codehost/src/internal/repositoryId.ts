/**
 * The host's own number for a repository. It sits apart from `AccessGrant.ts` so `answered.ts` can pair it with each listed path with no import
 * cycle; `AccessGrant.ts` gives it out under its own name.
 */
import { Schema } from "effect";

/**
 * The host's own number for a repository: a whole number above 0 that stays with the repository when it is renamed or moved, where its path
 * does not.
 *
 * @category models
 */
export const RepositoryId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/RepositoryId"),
);

export type RepositoryId = typeof RepositoryId.Type;
