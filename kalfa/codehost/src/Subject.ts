/**
 * What a listener's watch reads, saved as data, and `Subject.read`, which reads it once and gives its answer as JSON.
 *
 * **Details**
 *
 * A subject names one of three reads: a change request, its reviews, or one commit's checks. It is plain data, so a listener can save it
 * and send it across a process: its JSON form is the listener's own subject, `{ _tag, repository, number }` or
 * `{ _tag, repository, commit }`. `Subject.read` turns it into its `Read`, asks `CodeHost.get` once, and encodes the answer with that read's
 * own answer schema, but a check set without its summaries: a listener takes an answer of a limited size, and other programs write summaries as
 * long as they like. Two equal answers give equivalent JSON, so a listener can compare answers without knowing their kind. A read's
 * failure is `Subject.read`'s failure, as it came.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { Effect, Schema } from "effect";

import * as ChangeRequest from "./ChangeRequest.ts";
import * as Check from "./Check.ts";
import { CodeHost } from "./CodeHost.ts";
import type { ReadError } from "./Errors.ts";
import { Read } from "./Read.ts";
import { RepositoryPath } from "./RepositoryPath.ts";
import * as Review from "./Review.ts";

/**
 * Schema for what a watch reads: a change request, its reviews, or one repository commit's checks.
 *
 * @category models
 */
export const Subject = Schema.TaggedUnion({
  changeRequest: { repository: RepositoryPath, number: ChangeRequest.ChangeNumber },
  reviews: { repository: RepositoryPath, number: ChangeRequest.ChangeNumber },
  checks: { repository: RepositoryPath, commit: CommitId },
});

export type Subject = typeof Subject.Type;

/** Asks one read and encodes its answer as JSON. The answer was made by its schema's own constructors, so encoding it cannot fail. */
const answer = <A>(
  read: Read<A>,
  schema: Schema.Codec<A, unknown>,
  told: (value: A) => A = (value) => value,
) =>
  CodeHost.use((host) => host.get(read)).pipe(
    Effect.flatMap((value) =>
      Schema.encodeEffect(Schema.toCodecJson(schema))(told(value)).pipe(Effect.orDie),
    ),
  );

const withoutSummaries = ({ checks }: Check.CheckSet) =>
  new Check.CheckSet({
    checks: checks.map(({ name, state }) => new Check.Check({ name, state })),
  });

/**
 * Reads a subject once and gives its answer as JSON, by the answer's own schema: an optional change request, a review list or a check set
 * without summaries.
 *
 * @category reads
 */
export const read = (subject: Subject): Effect.Effect<Schema.Json, ReadError, CodeHost> =>
  Subject.match(subject, {
    changeRequest: ({ repository, number }) =>
      answer(
        Read.changeRequest(new ChangeRequest.ChangeRequestId({ repository, number })),
        Schema.Option(ChangeRequest.ChangeRequest),
      ),
    reviews: ({ repository, number }) =>
      answer(
        Read.reviews(new ChangeRequest.ChangeRequestId({ repository, number })),
        Review.ReviewList,
      ),
    checks: ({ repository, commit }) =>
      answer(Read.checks(repository, commit), Check.CheckSet, withoutSummaries),
  });
