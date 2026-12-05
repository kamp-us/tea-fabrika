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
 * defect `ProgramUnavailable`, which a supervised program restarts on. A refusal of the Ledger ends it with that refusal as the defect. Each open
 * is one entry too, `opened:<count>`: a second open of a name, in this layer or on another place, takes the process over, and the older copy's
 * next save is refused with `Journal.TakenOver`.
 */
import { BadRow, type Failure, RemoteLedger, RevisionConflict, StorageFailed, Unreachable } from "@kalfa/ledger";
import { Effect, Layer, Schema } from "effect";
import { openOn } from "./internal/journal.ts";
import { guardOf, runnerOf, streamOf, textOn } from "./internal/ledger.ts";
import { Journal } from "./Journal.ts";

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/**
 * The settings of the journal on the ledger: `conflicts` is the most conflicts in a row one save, or one open, takes before it fails. The app reads them through its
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
 * transaction and works the same over a connection as in memory. Each open reads the stream and appends its `opened` entry with the revision
 * it read, so a second open of a key, in this layer or another, takes it over. Settings that do not decode die when the layer is built.
 *
 * @category layers
 */
export const layer = (settings: Settings = defaults): Layer.Layer<Journal, never, RemoteLedger> =>
  Layer.effect(
    Journal,
    Effect.gen(function* () {
      const { conflicts } = yield* Schema.decodeUnknownEffect(Settings)(settings).pipe(Effect.orDie);
      const ledger = yield* RemoteLedger;

      return Journal.of({
        open: (name) =>
          Effect.gen(function* () {
            const stream = streamOf(name);
            const failures = new WeakMap();
            const run = runnerOf(yield* Effect.context(), ledger);

            return yield* openOn(
              textOn(stream, run, failures),
              stream,
              name,
              guardOf(conflicts, failures, unavailable),
            );
          }),
      });
    }),
  );
