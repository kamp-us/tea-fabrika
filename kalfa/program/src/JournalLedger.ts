/**
 * The journal on the Ledger, in the ledger entry point `@kalfa/program/ledger`: a journal that keeps each process's steps on the Ledger, so a
 * process started again after the app stopped gets its states back and runs only the step that was cut off.
 *
 * **Details**
 *
 * The app swaps one line, `Effect.provide(Journal.layerMemory)` for `Effect.provide(JournalLedger.layer())`, and gives a `RemoteLedger`; the program
 * does not change. A process keeps its journal on the Ledger stream `journal/<key>`, `key` being what `Journal.open` was given. Each save is one entry, appended with the revision
 * the journal just read, under an id built from what it saves, so a save sent twice is kept once. A conflict is read again and decided again, up to
 * `Settings.conflicts` in a row, and the process's code never sees it. A Ledger failure, or a save that met the bound, ends the process with the
 * defect `ProgramUnavailable`, which a supervised program restarts on. A refusal of the Ledger ends it with that refusal as the defect. One layer
 * opens a name once at a time: a second open of a name still open dies.
 */
import { BadRow, type Failure, RemoteLedger, RevisionConflict, StorageFailed, Unreachable } from "@kalfa/ledger";
import { Effect, Layer, Schema } from "effect";
import { fromJournal } from "./internal/journal.ts";
import { guardOf, runnerOf, streamOf, textOn } from "./internal/ledger.ts";
import { Journal } from "./Journal.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/**
 * The settings of the journal on the ledger: `conflicts` is the most conflicts in a row one save takes before it fails. The app reads them through its
 * own settings and hands them to `layer`.
 *
 * @category models
 */
export const Settings = Schema.Struct({ conflicts: Count });
export type Settings = typeof Settings.Type;

/**
 * The settings when nothing says otherwise: five conflicts in a row. A conflict on a stream with one writer comes from the journal's own save that
 * landed with its answer lost, which one read settles; more than a few in a row means a second writer, which more tries do not fix.
 *
 * @category constants
 */
export const defaults: Settings = { conflicts: 5 };

/**
 * The journal could not keep a process's steps: the Ledger failed, or a save met `conflicts` conflicts in a row. `reason` is what happened, the
 * Ledger's own failure or the last conflict, and is the error's `cause` too. A caller that retries checks `BadRow` first and never retries it.
 *
 * @category errors
 */
export class ProgramUnavailable extends Schema.TaggedError<ProgramUnavailable, { readonly brand: unique symbol }>()(
  "ProgramUnavailable",
  { reason: Schema.Union([Unreachable, StorageFailed, BadRow, RevisionConflict]) },
) {
  override readonly cause = this.reason;

  override get message(): string {
    return `the program's journal could not be kept: ${this.reason._tag}`;
  }
}

const unavailable = (reason: Failure | RevisionConflict) => new ProgramUnavailable({ reason });

/**
 * A journal on the Ledger: the journal under `key` is the stream `journal/<key>`. It asks only for the `RemoteLedger`, so it runs no
 * transaction and works the same over a connection as in memory. A second open of a key still open in this layer dies with an `Error` that names
 * the stream; the key is free again once the first open's scope closes. Settings that do not decode die when the layer is built.
 *
 * @category layers
 */
export const layer = (settings: Settings = defaults): Layer.Layer<Journal, never, RemoteLedger> =>
  Layer.effect(
    Journal,
    Effect.gen(function* () {
      const { conflicts } = yield* Schema.decodeUnknownEffect(Settings)(settings).pipe(Effect.orDie);
      const ledger = yield* RemoteLedger;
      const open = new Set<string>();

      const take = (stream: string) =>
        Effect.acquireRelease(
          Effect.suspend(() => {
            if (open.has(stream)) {
              return Effect.die(new Error(`the journal stream ${stream} is open already in this layer`));
            }

            open.add(stream);

            return Effect.void;
          }),
          () => Effect.sync(() => open.delete(stream)),
        );

      return Journal.of({
        open: (name) =>
          Effect.gen(function* () {
            const stream = streamOf(name);

            yield* take(stream);

            const failures = new WeakMap();
            const run = runnerOf(yield* Effect.context(), ledger);

            return fromJournal(textOn(stream, run, failures), stream, guardOf(conflicts, failures, unavailable));
          }),
      });
    }),
  );
