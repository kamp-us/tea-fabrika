/**
 * The Supervisor on the Ledger: each restart, each stop and each takeover of a supervised process kept on the stream
 * `supervisor/<process name>`.
 *
 * **Details**
 *
 * A record's id is its tag, then the pid of the life that died and its count, as `restart:<pid>.2`, or the pid alone for a takeover, as
 * `taken_over:<pid>`, so a record sent twice is kept once. A raw
 * run's records go under its program's name, since it has no process name. A Ledger failure is reported to Effect's `ErrorReporter` as
 * `ProgramUnavailable`, with the failure as its `reason`, and the restart goes on: a lost record never costs a restart.
 */
import { child, EntryId, EntryName, Failure, RemoteLedger } from "@kalfa/ledger";
import { Cause, Effect, ErrorReporter, Layer, Schema } from "effect";

import { ProgramUnavailable } from "./JournalLedger.ts";
import { Entry, Supervisor } from "./Supervisor.ts";

/**
 * The stream that holds the Supervisor's records of one process: the kind first, then the process name whole.
 *
 * @category constructors
 */
export const streamOf = (process: string): string => `supervisor/${process}`;

/** A record's id: its tag, then its pid and its count, as `restart:<pid>.3`; a takeover's, its pid alone: one life is taken over once. */
const idOf = (entry: Entry): EntryId => {
  switch (entry._tag) {
    case "restart":
    case "stop":
      return child(EntryName.make(entry._tag), EntryId.make(`${entry.pid}.${entry.restarts}`));
    case "taken_over":
      return child(EntryName.make(entry._tag), EntryId.make(entry.pid));
  }
};

const isFailure = Schema.is(Failure);

const encodeEntry = Schema.encodeSync(Schema.toCodecJson(Entry));

/**
 * The Supervisor, keeping each record on `supervisor/<process name>`. A Ledger failure is reported and the restart goes on; a refusal of the
 * Ledger is a defect with itself.
 *
 * @category layers
 */
export const layer: Layer.Layer<Supervisor, never, RemoteLedger> = Layer.effect(
  Supervisor,
  Effect.map(RemoteLedger, (ledger) =>
    Supervisor.of({
      record: (entry) =>
        ledger
          .append(streamOf(entry.process), idOf(entry), {
            type: entry._tag,
            body: encodeEntry(entry),
          })
          .pipe(
            Effect.asVoid,
            Effect.catch((error) =>
              isFailure(error)
                ? ErrorReporter.report(Cause.fail(new ProgramUnavailable({ reason: error })))
                : Effect.die(error),
            ),
          ),
    }),
  ),
);
