/**
 * One call to its answers, from a RemoteLedger, with no socket: an append and a wait answer once, a read gives a `Line` per entry then `Ended`, a list a
 * `Name` per stream then `Ended`, and a follow a `Line` per entry for as long as it runs. A refusal, a failure and a defect are answers too, so the stream never fails.
 */
import { Effect, Exit, Stream } from "effect";

import type { Revision } from "../../Entry.ts";
import type { EntryId } from "../../EntryId.ts";
import type { ReadOptions, RemoteLedger } from "../../Ledger.ts";
import type { Answer, Call } from "./wire.ts";

/** A stream's elements as answers, and its end, cleanly or not, as one `Ended`. */
const ending = <A, E>(
  stream: Stream.Stream<A, E>,
  each: (value: A) => Answer,
  end: (exit: Exit.Exit<void, E>) => Answer,
): Stream.Stream<Answer> =>
  stream.pipe(
    Stream.map(each),
    Stream.concat(Stream.sync(() => end(Exit.void))),
    Stream.catchCause((cause) => Stream.succeed(end(Exit.failCause(cause)))),
  );

/**
 * The answers to one call, from `ledger`.
 *
 * @category answers
 */
export const answer = (ledger: RemoteLedger["Service"], call: Call): Stream.Stream<Answer> => {
  switch (call._tag) {
    case "Append": {
      // The id and the revision go on as sent: the Ledger checks them again, and answers BadEntry for one that is no id or no revision.
      // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's text handed on unbranded, for the Ledger's own check (step 2)
      const id = call.id as EntryId;
      const options =
        call.expectedRevision === undefined
          ? undefined
          : // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the Ledger's own check (step 7)
            { expectedRevision: call.expectedRevision as Revision };

      return Stream.fromEffect(
        Effect.map(Effect.exit(ledger.append(call.stream, id, call.entry, options)), (exit) => ({
          _tag: "Appended" as const,
          ref: call.ref,
          exit,
        })),
      );
    }
    case "Wait":
      return Stream.fromEffect(
        // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the Ledger's own check
        Effect.map(Effect.exit(ledger.wait(call.stream, call.after as Revision)), (exit) => ({
          _tag: "Waited" as const,
          ref: call.ref,
          exit,
        })),
      );
    case "Read": {
      // An empty list goes on as sent: the Ledger answers EmptyTypes for it.
      // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's list handed on as sent, for the Ledger's own check
      const options: ReadOptions | undefined =
        call.types === undefined ? undefined : ({ types: call.types } as ReadOptions);

      return ending(
        // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the Ledger's own check
        ledger.read(call.stream, call.after as Revision, options),
        (entry) => ({ _tag: "Line", ref: call.ref, entry }),
        (exit) => ({ _tag: "Ended", ref: call.ref, exit }),
      );
    }
    case "Follow":
      // A follow never ends cleanly: its stream ends only when it fails, or when the call is stopped.
      return ending(
        // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a wire's number handed on unbranded, for the Ledger's own check
        ledger.follow(call.stream, call.after as Revision),
        (entry) => ({ _tag: "Line", ref: call.ref, entry }),
        (exit) => ({ _tag: "Ended", ref: call.ref, exit }),
      );
    case "Streams":
      return ending(
        ledger.streams(call.prefix),
        (name) => ({ _tag: "Name", ref: call.ref, name }),
        (exit) => ({ _tag: "Ended", ref: call.ref, exit }),
      );
  }
};
