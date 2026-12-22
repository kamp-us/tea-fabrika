/**
 * The facts CI keeps, each one Ledger entry: a build request came, a build was seated, the host said a build ended, a build was canceled.
 *
 * **Details**
 *
 * An entry's `type` is the fact's `_tag` and its body is the rest of the fact as JSON. Each id comes from one the Ledger allows: a request is kept under its
 * request id, a seat under `child("seated", build)`, and an ending or a cancel under `child("ended", build)`, so a resend of one fact is the same entry and the
 * Ledger keeps at most one ending of either kind for each build.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { child, type Entry, EntryName, type EntryId, type NewEntry } from "@kalfa/ledger";
import { Match, Result, Schema } from "effect";

import { BuildId, Canceler, JobName, PriorityClass, Report, RequestId } from "./Build.ts";

/**
 * Schema for one job a build runs, and whether it counts toward the verdict, as the settings said when the build was asked for.
 *
 * @category models
 */
export const Job = Schema.Struct({ name: JobName, counts: Schema.Boolean });

export type Job = typeof Job.Type;

const requested = {
  request: RequestId,
  commit: CommitId,
  class: PriorityClass,
  /** Its place among the builds the host heard of, from a host that gives one. */
  place: Schema.optionalKey(Schema.Int),
  jobs: Schema.NonEmptyArray(Job).check(
    Schema.makeFilter(
      (jobs: ReadonlyArray<Job>) =>
        jobs.some((job) => job.counts) || "at least one job that counts",
    ),
  ),
};

const seated = { build: BuildId };

const ended = { build: BuildId, jobs: Report };

const canceled = { build: BuildId, canceler: Canceler };

/**
 * A build request came: its request id, commit, class, its place when the host gives one, and each job it runs with whether it counts, one at least that counts.
 *
 * @category models
 */
export const Requested = Schema.TaggedStruct("Requested", requested);

/**
 * A waiting build was seated into a slot.
 *
 * @category models
 */
export const Seated = Schema.TaggedStruct("Seated", seated);

/**
 * The host said a running build ended, with its verdict for each job.
 *
 * @category models
 */
export const Ended = Schema.TaggedStruct("Ended", ended);

/**
 * A running build was canceled, with what stopped it.
 *
 * @category models
 */
export const Canceled = Schema.TaggedStruct("Canceled", canceled);

/**
 * Schema for any fact CI keeps.
 *
 * @category models
 */
export const Fact = Schema.Union([Requested, Seated, Ended, Canceled]);

export type Fact = typeof Fact.Type;

const SEATED = EntryName.make("seated");

const ENDED = EntryName.make("ended");

// An entry as CI keeps each fact: the fact's tag as its type, and the rest of the fact as its body, in JSON.
const Kept = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("Requested"),
    body: Schema.toCodecJson(Schema.Struct(requested)),
  }),
  Schema.Struct({
    type: Schema.Literal("Seated"),
    body: Schema.toCodecJson(Schema.Struct(seated)),
  }),
  Schema.Struct({ type: Schema.Literal("Ended"), body: Schema.toCodecJson(Schema.Struct(ended)) }),
  Schema.Struct({
    type: Schema.Literal("Canceled"),
    body: Schema.toCodecJson(Schema.Struct(canceled)),
  }),
]);

const encodeKept = Schema.encodeSync(Kept);

/**
 * The entry a fact is kept as, and the id it is kept under.
 *
 * @category conversions
 */
export const toEntry: (fact: Fact) => { readonly id: EntryId; readonly entry: NewEntry } =
  Match.type<Fact>().pipe(
    Match.tag("Requested", (fact) => ({
      id: fact.request,
      entry: encodeKept({ type: fact._tag, body: fact }),
    })),
    Match.tag("Seated", (fact) => ({
      id: child(SEATED, fact.build),
      entry: encodeKept({ type: fact._tag, body: fact }),
    })),
    Match.tag("Ended", (fact) => ({
      id: child(ENDED, fact.build),
      entry: encodeKept({ type: fact._tag, body: fact }),
    })),
    Match.tag("Canceled", (fact) => ({
      id: child(ENDED, fact.build),
      entry: encodeKept({ type: fact._tag, body: fact }),
    })),
    Match.exhaustive,
  );

const toFact = Match.type<typeof Kept.Type>().pipe(
  Match.discriminator("type")("Requested", ({ body }): Fact => Requested.make(body)),
  Match.discriminator("type")("Seated", ({ body }): Fact => Seated.make(body)),
  Match.discriminator("type")("Ended", ({ body }): Fact => Ended.make(body)),
  Match.discriminator("type")("Canceled", ({ body }): Fact => Canceled.make(body)),
  Match.exhaustive,
);

// An entry as CI reads it back: each fact is kept under the id `toEntry` gives it, so one under another id is no fact of CI's.
const Read = Schema.Struct({ id: Schema.String, kept: Kept }).check(
  Schema.makeFilter(
    ({ id, kept }: { readonly id: string; readonly kept: typeof Kept.Type }) =>
      toEntry(toFact(kept)).id === id || "a fact is kept under its own id",
  ),
);

const decodeRead = Schema.decodeUnknownResult(Read);

/**
 * The fact an entry keeps. An entry of a type CI does not know, with a body that is not the fact's, or kept under an id that is not the fact's own
 * (the request id, or the build's seat or ending, which a cancel shares), is a `SchemaError`.
 *
 * @category conversions
 */
export const fromEntry = (entry: Entry): Result.Result<Fact, Schema.SchemaError> =>
  Result.map(
    decodeRead({ id: entry.id, kept: { type: entry.type, body: entry.body } }),
    ({ kept }) => toFact(kept),
  );
