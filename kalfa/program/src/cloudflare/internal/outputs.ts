/**
 * The runner's writer of one process's output stream, `outputs/<process name>` (ticket 3226): each step's end, in order, as a `shown` entry
 * when it ended well and a `refused` entry when it failed typed, and at boot one `shown` for the steps the journal kept whose ends never
 * reached the stream. A program with no outputs has no view, so nothing reads its stream, and nothing here writes to it.
 *
 * **Details**
 *
 * An entry's id is `child("end", delivery id)`, the same for a `shown` and a `refused`, and its Ledger `type` is its tag, appended with no
 * expected revision. So a step has one id: a resend of the same body gets the first answer, and any other entry for that step, the catch-up's
 * `shown` after a kept `refused` among them (ticket 3360), is `IdReused`. `IdReused` counts as written, since the appends go in order and a
 * failed one ends the life, so an entry under that id means every end before it was written too. A Ledger failure fails `ProgramUnavailable`,
 * so the row keeps its cursor and a later wake catches up; any other refusal never heals, so it dies with itself, and the runner ends the
 * process with an `exited` fact naming it.
 */
import {
  child,
  EntryId,
  EntryName,
  Failure,
  IdReused,
  type RemoteLedger,
  Revision,
} from "@kalfa/ledger";
import { Cause, Effect, Option, Predicate, Schema, Stream } from "effect";

import { lastAppliedStep } from "../../internal/journal.ts";
import { inboxOf, unavailable } from "../../internal/ledgerFacts.ts";
import { given, hasArgs, type Parts } from "../../internal/parts.ts";
import type { Labelled, Life } from "../../internal/process.ts";
import { classOf, type Id, type Pid, type Name } from "../../internal/schemas.ts";
import { bufferContext, Names, StepBuffer } from "../../internal/step.ts";
import { outputStream } from "../../internal/streams.ts";
import { OutputEntry, showCodec } from "../../internal/view.ts";
import type { Opened } from "../../Journal.ts";
import { ProgramUnavailable } from "../../JournalLedger.ts";
import { DeliveryId } from "../../Step.ts";
import { forLife } from "./signals.ts";

/**
 * The tag a `refused` entry names: the first typed failure's `_tag` when it is a string, else an `Error`'s `name`, else its `typeof`, as
 * `classOf` reads a defect. Pure.
 */
export const readTag = (cause: Cause.Cause<unknown>): string => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));

  return Predicate.hasProperty(error, "_tag") && Predicate.isString(error._tag)
    ? error._tag
    : classOf(error);
};

type Stage = (entry: typeof OutputEntry.Type) => Effect.Effect<void>;

/** What one process's life writes to its output stream. */
export interface Outputs {
  /** Appends each end in order, a `shown` and a `refused` alike under `end:<id>`. */
  readonly write: (
    ends: ReadonlyArray<Labelled>,
    stage?: Stage,
  ) => Effect.Effect<void, ProgramUnavailable, unknown>;
  readonly finish: (
    opened: Opened,
    pending: typeof OutputEntry.Type | undefined,
    args: unknown,
  ) => Effect.Effect<void, unknown, unknown>;
  readonly resume: (
    entry: typeof OutputEntry.Type,
    delivery: DeliveryId,
  ) => Effect.Effect<void, ProgramUnavailable>;
  /**
   * At boot: the inbox entries past `from` up to the Model's cursor that `answered` does not hold get one `shown` of the Model as it stands,
   * under `end:<the last of them>`. Nothing when there are none.
   */
  readonly catchUp: (
    from: number,
    life: Pick<Life, "cursor" | "present">,
    answered: ReadonlySet<string>,
  ) => Effect.Effect<void, unknown, unknown>;
}

const isFailure = Schema.is(Failure);

const isReused = Schema.is(IdReused);

/** The name every output entry's id takes: `end:<the delivery id it answers>`. */
const END = EntryName.make("end");

const encodeEntry = Schema.encodeEffect(Schema.toCodecJson(OutputEntry));

/** The writer of `process`'s output stream on `ledger`, for a program of `parts`. */
export const outputsOn = (
  ledger: RemoteLedger["Service"],
  process: Name,
  parts: Parts,
  id?: Id,
  pid?: Pid,
): Outputs => {
  const codec = showCodec<unknown>(parts);
  const stream = outputStream(process);

  /** One entry, under the delivery id it answers, by the rule of the module's comment. */
  const append = (entry: typeof OutputEntry.Type, answers: DeliveryId, stage?: Stage) =>
    Effect.gen(function* () {
      const body = yield* Effect.orDie(encodeEntry(entry));

      if (stage) yield* stage(entry);
      yield* ledger
        .append(stream, child(END, EntryId.make(answers)), { type: entry._tag, body })
        .pipe(
          Effect.asVoid,
          Effect.catch((error) =>
            isFailure(error)
              ? Effect.fail(new ProgramUnavailable({ reason: error }))
              : isReused(error)
                ? Effect.void
                : Effect.die(error),
          ),
        );
    });

  /** A shown value in its JSON form: a value its own schema refuses dies, since the program showed what its outputs refuse. */
  const shown = (
    value: unknown,
    answers: ReadonlyArray<DeliveryId>,
    under: DeliveryId,
    stage?: Stage,
  ) =>
    codec === undefined
      ? Effect.void
      : Effect.flatMap(Effect.orDie(Schema.encodeEffect(codec)(value)), (json) =>
          append({ _tag: "shown", answers, value: json }, under, stage),
        );

  const one = (end: Labelled, stage?: Stage) =>
    end._tag === "shown"
      ? shown(end.value, [end.answers], end.answers, stage)
      : append(
          { _tag: "refused", answers: end.answers, error: readTag(end.cause) },
          end.answers,
          stage,
        );

  return {
    resume: append,
    // The writer serializes outputs before taking another step, so at most the last
    // confirmed answer can still be missing. Never boot the machine to recover it.
    finish: Effect.fnUntraced(function* (opened, pending, args) {
      const step = yield* lastAppliedStep(opened);
      if (!step || !parts.output) return;
      const { id, model, refusal } = step;
      const kept = yield* unavailable(
        Stream.runHead(
          ledger
            .read(stream, Revision.make(0))
            .pipe(Stream.filter((entry) => entry.id === child(END, EntryId.make(id)))),
        ),
      );
      if (Option.isSome(kept)) return;
      if (pending) {
        if (
          pending._tag === "shown"
            ? pending.answers.length !== 1 || pending.answers[0] !== id
            : pending.answers !== id
        )
          return yield* Effect.die(
            new Error("saved output does not answer the last confirmed step"),
          );
        return yield* append(pending, id);
      }
      if (refusal !== undefined)
        return yield* append({ _tag: "refused", answers: id, error: refusal }, id);
      const names = new Names(parts.name, parts.declaration, parts.committed !== undefined);
      const value = yield* parts
        .output(given(args, hasArgs(parts)))
        .pipe(Effect.provideContext(bufferContext(new StepBuffer(names, model.states, "outputs"))));
      yield* shown(value, [id], id);
    }),
    write: (ends, stage) =>
      codec === undefined
        ? Effect.void
        : Effect.forEach(ends, (end) => one(end, stage), { discard: true }),
    catchUp: (from, life, answered) =>
      Effect.gen(function* () {
        const to = life.cursor();

        if (codec === undefined || to <= from) {
          return;
        }

        const entries = yield* unavailable(
          Stream.runCollect(
            ledger
              .read(inboxOf(process), Revision.make(from))
              .pipe(Stream.takeWhile((entry) => entry.revision <= to)),
          ),
        );
        const gap = entries.flatMap((entry) =>
          !forLife(entry, id, pid) || answered.has(entry.id) ? [] : [DeliveryId.make(entry.id)],
        );
        const last = gap.at(-1);

        if (last === undefined) {
          return;
        }

        const value = yield* life.present;

        if (Option.isSome(value)) {
          yield* shown(value.value, gap, last);
        }
      }),
  };
};
