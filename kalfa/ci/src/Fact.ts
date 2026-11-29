/**
 * The facts CI keeps, each one Ledger entry: a build request came, a build was admitted, the host said a build ended.
 *
 * **Details**
 *
 * An entry's `type` is the fact's `_tag` and its body is the rest of the fact as JSON. Each id comes from one the Ledger allows: a request is kept under its
 * request id, an admit under `child("admitted", build)` and an ending under `child("ended", build)`, so a resend of one fact is the same entry.
 */
import { CommitId } from "@kalfa/git/CommitId";
import { child, type Entry, EntryName, type EntryId, type NewEntry } from "@kalfa/ledger";
import { Match, Result, Schema } from "effect";
import { BuildId, JobName, PriorityClass, Report, RequestId } from "./Build.ts";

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
  jobs: Schema.NonEmptyArray(Job),
};

const admitted = { build: BuildId };

const ended = { build: BuildId, jobs: Report };

/**
 * A build request came: its request id, commit, class, and each job it runs with whether it counts.
 *
 * @category models
 */
export const Requested = Schema.TaggedStruct("Requested", requested);

/**
 * A waiting build was admitted into a slot.
 *
 * @category models
 */
export const Admitted = Schema.TaggedStruct("Admitted", admitted);

/**
 * The host said a running build ended, with its verdict for each job.
 *
 * @category models
 */
export const Ended = Schema.TaggedStruct("Ended", ended);

/**
 * Schema for any fact CI keeps.
 *
 * @category models
 */
export const Fact = Schema.Union([Requested, Admitted, Ended]);

export type Fact = typeof Fact.Type;

const ADMITTED = EntryName.make("admitted");

const ENDED = EntryName.make("ended");

// An entry as CI keeps each fact: the fact's tag as its type, and the rest of the fact as its body, in JSON.
const Kept = Schema.Union([
  Schema.Struct({ type: Schema.Literal("Requested"), body: Schema.toCodecJson(Schema.Struct(requested)) }),
  Schema.Struct({ type: Schema.Literal("Admitted"), body: Schema.toCodecJson(Schema.Struct(admitted)) }),
  Schema.Struct({ type: Schema.Literal("Ended"), body: Schema.toCodecJson(Schema.Struct(ended)) }),
]);

const encodeKept = Schema.encodeSync(Kept);

const decodeKept = Schema.decodeUnknownResult(Kept);

/**
 * The entry a fact is kept as, and the id it is kept under.
 *
 * @category conversions
 */
export const toEntry: (fact: Fact) => { readonly id: EntryId; readonly entry: NewEntry } = Match.type<Fact>().pipe(
  Match.tag("Requested", (fact) => ({ id: fact.request, entry: encodeKept({ type: fact._tag, body: fact }) })),
  Match.tag("Admitted", (fact) => ({
    id: child(ADMITTED, fact.build),
    entry: encodeKept({ type: fact._tag, body: fact }),
  })),
  Match.tag("Ended", (fact) => ({ id: child(ENDED, fact.build), entry: encodeKept({ type: fact._tag, body: fact }) })),
  Match.exhaustive,
);

const toFact = Match.type<typeof Kept.Type>().pipe(
  Match.discriminator("type")("Requested", ({ body }): Fact => Requested.make(body)),
  Match.discriminator("type")("Admitted", ({ body }): Fact => Admitted.make(body)),
  Match.discriminator("type")("Ended", ({ body }): Fact => Ended.make(body)),
  Match.exhaustive,
);

/**
 * The fact an entry keeps. An entry of a type CI does not know, or with a body that is not the fact's, is a `SchemaError`.
 *
 * @category conversions
 */
export const fromEntry = (entry: Entry): Result.Result<Fact, Schema.SchemaError> =>
  Result.map(decodeKept({ type: entry.type, body: entry.body }), toFact);
