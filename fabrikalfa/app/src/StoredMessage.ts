/**
 * The message behind a deferred use, read back from the inbox as its sender saved it. The project host's `bind` compares the whole stored
 * message, which one rebuilt from a program's input need not equal: it may hold a key the program does not know.
 */
import { EntryId, type Ledger } from "@kalfa/ledger";
import { SendFailed } from "@kalfa/os";
import type { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Data, Effect, Option, Redacted, Result, Schema } from "effect";

const strict = { onExcessProperty: "error" } as const;

export type Stored = Data.TaggedEnum<{
  /** The message exactly as its sender saved it. */
  Found: { readonly message: Schema.Json; readonly process: typeof Process.Name.Type };
  /** This process's inbox holds no message of its own under that id. */
  Missing: {};
  /** Nobody waits: the process ended, or another program or version holds its name. */
  Ended: {};
}>;
export const Stored = Data.taggedEnum<Stored>();

/** A read that failed or died, as a failure the caller asks again after. */
export const unavailable = (cause: unknown) =>
  new SendFailed({ reason: "unavailable", cause: Redacted.make(cause) });

/** Reads the message behind a deferred use. Made once per project host, so it looks up each process's name once. */
export const storedMessages = (
  ledger: Ledger["Service"],
  program: { readonly name: string; readonly version: string },
) => {
  const names = new Map<typeof Process.Id.Type, typeof Process.Name.Type>();
  const nameOf = Effect.fnUntraced(function* (id: typeof Process.Id.Type) {
    const known = names.get(id);
    if (known !== undefined) return known;
    const found = (yield* ProcessLedger.registrationsOn(ledger)).find(
      ({ holder }) => holder?.id === id,
    )?.holder?.process;
    if (found !== undefined) names.set(id, found);
    return found;
  });
  return Effect.fnUntraced(
    function* (id: Program.DeliveryId) {
      const recipient = yield* ProcessLedger.Recipient;
      const name = recipient && (yield* nameOf(recipient));
      if (!name) return Stored.Ended();
      const read = yield* ledger.transaction((tx) =>
        Result.map(ProcessLedger.registration(tx, name, recipient), ({ holder, life }) =>
          holder?.id !== recipient ||
          holder.program !== program.name ||
          holder.version !== program.version ||
          life.closing ||
          // A process still starting has not ended.
          (life.started !== undefined && life.fate._tag === "gone")
            ? "ended"
            : tx.get(InboxLedger.streamOf(name), EntryId.make(id)),
        ),
      );
      const entry = yield* Effect.fromResult(read);
      if (entry === "ended") return Stored.Ended();
      return entry.pipe(
        Option.filter(({ type }) => type === "addressed"),
        Option.flatMap(({ body }) =>
          Schema.decodeUnknownOption(ProcessLedger.Addressed, strict)(body),
        ),
        Option.filter(({ to }) => to.id === recipient),
        Option.match({
          onNone: () => Stored.Missing(),
          onSome: ({ message }) => Stored.Found({ message, process: name }),
        }),
      );
    },
    // A read that failed or died says nothing about the process, so it is never `Ended`: the caller asks again.
    Effect.mapError(unavailable),
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
};
