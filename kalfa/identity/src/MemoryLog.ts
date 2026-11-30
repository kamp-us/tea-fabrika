/**
 * The memory log, the `@kalfa/identity/memory` entry point: a membership log kept in the process.
 *
 * **Details**
 *
 * It keeps each change as its one text (`Signed.Json`) and decodes it on the way out, as the memory ledger keeps JSON text, so a caller that changes a signed
 * value after `append`, or the list `read` gave, changes nothing kept. `append` compares the revision it was given with the head and keeps the change in one
 * step. Its calls never fail. It imports no kalfa package.
 */
import { Effect, Layer, Option, Result, Schema, Stream, SubscriptionRef } from "effect";
import { Revision } from "./Ids.ts";
import { MembershipLog, RevisionConflict } from "./MembershipLog.ts";
import * as Signed from "./Signed.ts";

const encode = Schema.encodeSync(Signed.Json);

const decode = Schema.decodeSync(Signed.Json);

/**
 * A new, empty membership log.
 *
 * @category constructors
 */
export const make: Effect.Effect<MembershipLog["Service"]> = Effect.gen(function* () {
  const ref = yield* SubscriptionRef.make<ReadonlyArray<string>>([]);

  return MembershipLog.of({
    read: (after) =>
      SubscriptionRef.get(ref).pipe(Effect.map((texts) => texts.slice(after).map((text) => decode(text)))),
    append: (signed, expected) =>
      SubscriptionRef.modify(
        ref,
        (texts): readonly [Result.Result<Revision, RevisionConflict>, ReadonlyArray<string>] =>
          texts.length === expected
            ? [Result.succeed(Revision.make(expected + 1)), [...texts, encode(signed)]]
            : [Result.fail(new RevisionConflict({ expected, actual: Revision.make(texts.length) })), texts],
      ).pipe(Effect.flatMap(Effect.fromResult)),
    wait: (after) =>
      SubscriptionRef.changes(ref).pipe(
        Stream.filter((texts) => texts.length > after),
        Stream.runHead,
        Effect.flatMap((found) =>
          Option.match(found, {
            onNone: () => Effect.die(new Error("the memory log's changes ended")),
            onSome: (texts) => Effect.succeed(Revision.make(texts.length)),
          }),
        ),
      ),
  });
});

/**
 * A new, empty membership log for each build.
 *
 * @category layers
 */
export const layer: Layer.Layer<MembershipLog> = Layer.effect(MembershipLog, make);
