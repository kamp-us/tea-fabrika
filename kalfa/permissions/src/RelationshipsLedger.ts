/**
 * The relationship stream and its synchronous replay inside a Ledger transaction or admission.
 * Replay trusts the admission's decision and checks each kept change against the supplied model.
 */
import { BadRow, Failure, Revision, type Transaction } from "@kalfa/ledger";
import { Option, Redacted, Result, Schema } from "effect";

import { PermissionsUnavailable } from "./Errors.ts";
import { type Declared, recall } from "./internal/declare.ts";
import { accepted, type Kept, Relationships, validate } from "./internal/walk.ts";
import type { Model, Types } from "./Model.ts";

/** All kept relationships live on this stream. @category constants */
export const STREAM = "permissions/relationships";

/** An entry's type and body. Sender stamps belong in the Ledger's metadata. @category models */
export const Change = Schema.Struct({
  type: Schema.Literals(["First", "Write", "Delete"]),
  body: Schema.Struct({
    object: Schema.String,
    relation: Schema.String,
    subject: Schema.String,
  }),
});

export type Change = typeof Change.Type;

const decode = Schema.decodeUnknownResult(Change, { onExcessProperty: "error" });
const isFailure = Schema.is(Failure);
const badRow = (cause: unknown) => new BadRow({ cause: Redacted.make(cause) });

const checked = (name: string, declared: Declared, types: string[], { type, body }: Change) =>
  Result.try({
    try: () => {
      const rule = validate(name, declared, body, types, STREAM);
      if (
        rule.change === undefined ||
        (type === "First" && rule.holds !== "one") ||
        (type === "Delete" && rule.holds !== "many")
      ) {
        throw new Error(`Cannot apply ${type} to ${body.object}.${body.relation}`);
      }
      return accepted(type, body, rule.holds);
    },
    catch: badRow,
  });

/**
 * Read from the start through this step's own appends. A bad change fails the entire read.
 * Provider storage faults may fail the enclosing Ledger operation itself.
 *
 * @category reads
 */
export const readIn = <T extends Types>(
  model: Model<T>,
  tx: Transaction,
): Result.Result<Relationships, PermissionsUnavailable> => {
  const declared = recall(model);
  if (declared === undefined) {
    throw new Error("readIn requires a model made by Model.make");
  }

  const types = [...declared.keys()];
  let failure: Failure | undefined;
  // Fold once across pages. Stop at the first failure and discard the partial index.
  const changes = function* (): Iterable<Kept> {
    let after = Option.some(Revision.make(0));
    while (Option.isSome(after)) {
      const cursor = after.value;
      const page = Result.try(() => tx.read(STREAM, cursor));
      if (Result.isFailure(page)) {
        if (!isFailure(page.failure)) throw page.failure;
        failure = page.failure;
        return;
      }
      for (const { type, body } of page.success.entries) {
        const entry = decode({ type, body });
        if (Result.isFailure(entry)) {
          failure = badRow(entry.failure);
          return;
        }
        const change = checked(model.name, declared, types, entry.success);
        if (Result.isFailure(change)) {
          failure = change.failure;
          return;
        }
        yield change.success;
      }
      after = page.success.next;
    }
  };
  const kept = Relationships.fold(changes());
  return failure === undefined
    ? Result.succeed(kept)
    : Result.fail(new PermissionsUnavailable({ reason: failure }));
};
