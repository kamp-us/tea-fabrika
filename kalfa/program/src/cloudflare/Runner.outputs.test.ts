// O1 to O4, O6 and O7: the runner writes each step's end to the process's output stream (ticket 3226). A `shown` entry for a step that ended
// well, a `refused` entry for one that failed typed, one per step, timers included, under one id, `child("end", delivery id)`, whatever its
// tag (ticket 3529); a step whose end never reached the stream is caught up by the next life; an output append the Ledger refuses ends the process. Every law runs the runner's core in
// Node over the world of `Runner.test-support.ts`, with Effect's TestClock: no workerd. The stream is named as text here, `outputs/<name>`, so
// these laws read what the runner wrote without the code that names it (O8 holds that).
import { expect, it } from "@effect/vitest";
import { child, type Entry, EntryId, EntryName } from "@kalfa/ledger";
import {
  Arbitrary,
  Cause,
  Clock,
  DateTime,
  Effect,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import { Process, Program, State } from "../index.ts";
import { tracing } from "../laws/support.test-support.ts";
import { DeliveryId } from "../Step.ts";
import { decodeEntry, define, heard, page, type Page, sent } from "../view.ts";
import {
  Add,
  Arm,
  between,
  check,
  counterCall,
  finishing,
  Fail,
  type OutputTrouble,
  Pad,
  pick,
  shower,
  showerCall,
  type Trouble,
  type World,
  world,
} from "./Runner.test-support.ts";

const PLACE = "place-a";

/** Short times, so a drawn script crosses several rechecks. */
const SETTINGS = { recheck: "2 seconds", retry: "1 second" } as const;

const RECHECK = 2_000;

/** The names a script hosts: up to three processes of one program. */
const NAMES = ["p:0", "p:1", "p:2"] as const;

/** The shower's view: its `data` is the codec the runner writes `shown` values with. */
const view = define(shower, { render: () => null });

const decode = decodeEntry(view);

/** The output stream of `name`, as text. */
const streamOf = (name: string) => `outputs/${name}`;

/** The entry id an end answering `id` is kept under, a `shown` or a `refused` alike: `end:<id>`, named here, not by the code that writes it. */
const idOf = (id: string) => child(EntryName.make("end"), EntryId.make(id));

const oneOf = <A>(choices: ReadonlyArray<Arbitrary.Arbitrary<A>>): Arbitrary.Arbitrary<A> =>
  Arbitrary.flatMap(pick(choices), (choice) => choice);

// ---- (d) delivery ids

const ALPHABET = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:-"];

/** (d) 1 to 255 characters of an entry id's alphabet, with the lengths at the edges of `child`'s hashing, 1, 251, 252 and 255, drawn often. */
const ids: Arbitrary.Arbitrary<string> = Arbitrary.flatMap(
  oneOf([pick([1, 251, 252, 255]), between(1, 255)]),
  (length) =>
    Arbitrary.map(
      Arbitrary.array(pick(ALPHABET), { minLength: length, maxLength: length }),
      (chars) => chars.join(""),
    ),
);

/** A drawn id no earlier press of the script took: the same length when it can, its start changed to a count. */
const uniqueOf = (raw: string, taken: Set<string>): string => {
  let id = raw;

  for (let count = 0; taken.has(id); count += 1) {
    const mark = `${count}-`;

    id = raw.length > mark.length ? `${mark}${raw.slice(mark.length)}` : `${mark}${raw}`;
  }

  taken.add(id);

  return id;
};

// ---- (a) scripts, and (b) the troubles on the output stream

/** One move of a drawn script. */
type Move =
  | {
      readonly _tag: "append";
      readonly to: number;
      readonly message: "add" | "arm" | "fail";
      readonly value: number;
      readonly same: boolean;
      readonly quiet: boolean;
      readonly id: string;
    }
  | { readonly _tag: "wake"; readonly cause: "alarm" | "stream" | "start" }
  | { readonly _tag: "advance"; readonly millis: number }
  | { readonly _tag: "reset" }
  | { readonly _tag: "cut"; readonly to: number; readonly id: string; readonly fails: boolean }
  | { readonly _tag: "lostRefusal"; readonly to: number; readonly id: string }
  | { readonly _tag: "trouble"; readonly trouble: Trouble };

/** (a) the moves of R1's scripts, with `fail` beside `add` and `arm`, each press under a drawn id (d). */
const baseMoves: ReadonlyArray<Arbitrary.Arbitrary<Move>> = [
  Arbitrary.map(
    Arbitrary.all({
      to: between(0, 2),
      message: pick(["add", "arm", "fail"] as const),
      value: between(0, 3 * RECHECK),
      same: pick([false, true]),
      quiet: pick([false, false, true]),
      id: ids,
    }),
    (drawn): Move => ({ _tag: "append", ...drawn }),
  ),
  Arbitrary.map(pick(["alarm", "stream", "start"] as const), (cause): Move => ({
    _tag: "wake",
    cause,
  })),
  Arbitrary.map(between(0, 2 * RECHECK), (millis): Move => ({ _tag: "advance", millis })),
  Arbitrary.map(pick([0]), (): Move => ({ _tag: "reset" })),
  // A cut step that fails typed when it runs again: its `refused` is the recovered end at the next boot (3226).
  Arbitrary.map(
    Arbitrary.all({ to: between(0, 2), id: ids, fails: pick([false, true]) }),
    (drawn): Move => ({
      _tag: "cut",
      ...drawn,
    }),
  ),
];

/**
 * (r) a lost refusal: the next append to `outputs/`, most often the `refused` of the press this move makes, is kept and its answer lost. It
 * reaches the Ledger's same-id check at the next boot's catch-up (3360, 3529).
 */
const lostRefusals: Arbitrary.Arbitrary<Move> = Arbitrary.map(
  Arbitrary.all({ to: between(0, 2), id: ids }),
  (drawn): Move => ({ _tag: "lostRefusal", ...drawn }),
);

/**
 * (b) one trouble, armed at a drawn point of the script: the k-th append to `outputs/` fails, is kept and its answer lost, or is held until
 * the wake is cut; or the world's failure at any call. `BadRow` is left out: it never heals, so it ends the process (R7 holds that).
 */
const troubles: Arbitrary.Arbitrary<Move> = Arbitrary.map(
  oneOf<Trouble>([
    Arbitrary.map(
      Arbitrary.all({
        at: between(0, 4),
        how: pick<OutputTrouble>(["Unreachable", "StorageFailed", "lose", "hold"]),
      }),
      (drawn): Trouble => ({ _tag: "Outputs", ...drawn }),
    ),
    Arbitrary.map(
      Arbitrary.all({
        at: between(0, 14),
        failure: pick(["Unreachable", "StorageFailed"] as const),
      }),
      (drawn): Trouble => ({ _tag: "Fails", ...drawn }),
    ),
  ]),
  (trouble): Move => ({ _tag: "trouble", trouble }),
);

/** A script over `moves`: how many processes it hosts, and its moves. */
const scriptsOf = (moves: ReadonlyArray<Arbitrary.Arbitrary<Move>>) =>
  Arbitrary.all({
    hosted: between(1, 3),
    moves: Arbitrary.array(oneOf(moves), { minLength: 1, maxLength: 14 }),
  });

const scripts = scriptsOf(baseMoves);

const troubled = scriptsOf([...baseMoves, troubles, troubles, lostRefusals, lostRefusals]);

type Script = typeof scripts extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One press a script made: its id, its message, the value an `add` adds, and whether its step fails typed. */
interface Pressed {
  readonly id: string;
  readonly message: "add" | "arm" | "fail" | "hold";
  readonly value: number;
  readonly same: boolean;
  readonly fails: boolean;
  readonly body: { readonly _tag: string; readonly fails?: boolean };
}

/** What a script appended to one process, in order. */
interface Fold {
  readonly presses: Array<Pressed>;
}

/** Starts the script's processes at `PLACE`, each of `program`. */
const startAll = (w: World, script: Script, program: "shower" | "counter") =>
  Effect.gen(function* () {
    for (const name of NAMES.slice(0, script.hosted)) {
      const answer = yield* w.start(
        PLACE,
        program === "shower" ? showerCall(name) : counterCall(name),
      );

      expect(answer._tag, `${name} started`).toBe("started");
    }
  });

/** Plays a script's moves, each wake under `guarded`, so a held output append cuts its wake; gives each process's presses. */
const play = (w: World, script: Script) =>
  Effect.gen(function* () {
    const folds = new Map<string, Fold>(
      NAMES.slice(0, script.hosted).map((name) => [name, { presses: [] }]),
    );
    const taken = new Set<string>();
    let others = 0;

    for (const move of script.moves) {
      switch (move._tag) {
        case "append": {
          const name = NAMES[move.to % script.hosted] ?? "p:0";
          const id = uniqueOf(move.id, taken);
          const body =
            move.message === "add"
              ? Add.make({ n: move.value })
              : move.message === "arm"
                ? Arm.make({ after: move.value })
                : Fail.make(move.same ? { same: true } : {});

          yield* Effect.orDie(w.append(name, body, id));
          folds.get(name)?.presses.push({
            id,
            message: move.message,
            value: move.value,
            same: move.same,
            fails: move.message === "fail",
            body,
          });
          yield* w.guarded(
            PLACE,
            w.deliver(() => move.quiet),
          );
          break;
        }
        case "wake":
          if (move.cause === "alarm") {
            yield* w.guarded(PLACE, w.alarm(PLACE));
          } else if (move.cause === "stream") {
            yield* w.guarded(PLACE, w.woken(PLACE, "inbox/nobody"));
          } else {
            others += 1;
            // A start the Ledger fails answers with `ProgramUnavailable`, its row kept for a later wake: the script goes on.
            yield* w.guarded(PLACE, Effect.exit(w.start(PLACE, counterCall(`other:${others}`))));
          }

          yield* w.guarded(PLACE, w.deliver());
          break;
        case "advance":
          yield* TestClock.adjust(move.millis);
          break;
        case "reset":
          yield* w.reset(PLACE);
          break;
        case "cut": {
          // A cut needs its wake to reach the held step: with a trouble armed, a failure before it would end the wake first.
          if ((yield* w.at(PLACE)).trouble !== undefined) {
            break;
          }

          const name = NAMES[move.to % script.hosted] ?? "p:0";
          const id = uniqueOf(move.id, taken);

          yield* w.cut(PLACE, name, id, move.fails);
          folds.get(name)?.presses.push({
            id,
            message: "hold",
            value: 0,
            same: false,
            fails: move.fails,
            body: move.fails ? { _tag: "hold", fails: true } : { _tag: "hold" },
          });
          break;
        }
        case "lostRefusal": {
          const name = NAMES[move.to % script.hosted] ?? "p:0";
          const id = uniqueOf(move.id, taken);
          const body = Fail.make({});

          yield* w.arm(PLACE, { _tag: "Outputs", at: 0, how: "lose" });
          yield* Effect.orDie(w.append(name, body, id));
          folds
            .get(name)
            ?.presses.push({ id, message: "fail", value: 0, same: false, fails: true, body });
          yield* w.guarded(PLACE, w.deliver());
          break;
        }
        case "trouble":
          yield* w.arm(PLACE, move.trouble);
          break;
      }
    }

    return folds;
  });

/** The clock moved past every timer, then the alarm rung and the wakes handed on until nothing is left, each wake under `guarded`. */
const drain = (w: World) =>
  Effect.gen(function* () {
    yield* TestClock.adjust(10 * RECHECK);

    for (let round = 0; round < 8; round += 1) {
      const state = yield* w.at(PLACE);
      const now = yield* Clock.currentTimeMillis;

      if (state.alarm !== undefined && state.alarm > now) {
        yield* TestClock.setTime(state.alarm);
      }

      yield* w.guarded(PLACE, w.alarm(PLACE));
      yield* w.guarded(PLACE, w.deliver());
    }
  });

/** The answer id of an output entry's body: a `shown` that answers one id, or a `refused`. */
const answerOf = (entry: Entry): string => {
  const read = decode(entry.body);

  if (Result.isFailure(read)) {
    throw new Error(`an entry of ${entry.stream} does not decode: ${String(read.failure)}`);
  }

  return read.success._tag === "refused" ? read.success.answers : (read.success.answers[0] ?? "");
};

// O1. Plants: write only inbox steps' ends (drop `fireDue`'s); write the batch's last end alone listing every id; write `value` without
// `showCodec` (red on the `DateTimeUtc` field); build the id as `end:${id}` text (red at 252+ characters); name the id by the entry's tag, `child(tag, id)` (red: a `refused`'s id).
it.effect.prop(
  "O1 property: with no Ledger trouble, after a final drain each shower's output stream holds one entry per step in step order: a shown listing only its press when it ended well, a refused naming its press and Refused when it failed typed, one entry answering timer:<ref> per timer; each shown decodes to the output of the plain fold up to its step; each entry's type is its tag and its id end:<id>, a shown's and a refused's alike; a cut step's entry is written once",
  { script: scripts },
  ({ script }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* startAll(w, script, "shower");

      const folds = yield* play(w, script);

      yield* drain(w);

      for (const [name, fold] of folds) {
        const entries = yield* w.entries(streamOf(name));
        const answered = entries.map(answerOf);

        expect(
          answered.filter((id) => !id.startsWith("timer:")),
          `${name}: one entry per press, in order`,
        ).toEqual(fold.presses.map((press) => press.id));
        expect(
          answered.filter((id) => id.startsWith("timer:")).length,
          `${name}: one entry per timer`,
        ).toBe(fold.presses.filter((press) => press.message === "arm").length);

        const byId = new Map(fold.presses.map((press) => [press.id, press]));
        let total = 0;
        let fired = 0;

        for (const entry of entries) {
          const read = Result.getOrThrow(decode(entry.body));
          const id = answerOf(entry);
          const press = byId.get(id);

          if (press?.message === "add") {
            total += press.value;
          }

          if (id.startsWith("timer:")) {
            fired += 1;
          }

          expect(entry.type, `${name}: the type of ${id} is its tag`).toBe(read._tag);
          expect(entry.id, `${name}: the id of ${id}`).toBe(idOf(id));

          if (read._tag === "refused") {
            expect(press?.fails, `${name}: only a step that fails typed is refused`).toBe(true);
            expect(read.error, `${name}: the error's tag`).toBe("Refused");
            continue;
          }

          expect(press?.fails, `${name}: a step that fails typed is never shown`).not.toBe(true);
          expect(read.answers, `${name}: a shown answers only its step`).toEqual([id]);
          expect(
            {
              total: read.value.total,
              fired: read.value.fired,
              at: DateTime.toEpochMillis(read.value.at),
              pad: read.value.pad,
            },
            `${name}: the shown of ${id} is the fold up to it`,
          ).toEqual({ total, fired, at: total, pad: "" });
        }
      }
    }).pipe(Effect.scoped),
  check(40),
);

// O1, pinned: the plan's catch-up read every step past the row's cursor as one whose end never reached the stream, and a wake cut after a
// refused step wrote a second entry, a `shown`, for it. Under one id per step the Ledger answers such a `shown` `IdReused`, so the stream
// alone no longer shows the bug; the world's log of output appends does: each end is appended once. Plants: put the row's cursor only once
// the life returns, not after each step (runner.ts, the put in the step loop); drop the row put after boot; drop the `answered` filter in
// `catchUp` (each adds a needless append, answered `IdReused`); per-tag ids (`shown:held`, not `end:held`).
it.effect(
  "O1 pinned: a fail and then a hold cut inside its step, in one wake: after the next wakes the stream holds one entry per step, refused then shown",
  () =>
    // pinned: the one run O1's scripts draw rarely, a refused end on the stream before a cut in the same wake.
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });
      const name = "p:0";

      yield* w.start(PLACE, showerCall(name));
      yield* Effect.orDie(w.append(name, Fail.make({}), "failed"));
      w.pending.length = 0;
      yield* w.cut(PLACE, name, "held");
      yield* drain(w);

      expect(
        (yield* w.entries(streamOf(name))).map((entry) => entry.id),
        "one entry per step",
      ).toEqual([idOf("failed"), idOf("held")]);
      expect(
        w.outputs.map((one) => [one.id, one.answer]),
        "each end appended once",
      ).toEqual([
        [idOf("failed"), "Placed"],
        [idOf("held"), "Placed"],
      ]);
    }).pipe(Effect.scoped),
);

// O1, pinned: two cut steps in a row that each fail typed when they run again. The second cut's wake boots with the first as its recovered
// step, writes its `refused`, then holds on the second. Under one id per step a `shown` the catch-up adds for a recovered step is `IdReused`,
// so the stream alone no longer shows the bug; the world's log of output appends does: each end is appended once. Plants: drop the `answered`
// filter in `catchUp`; drop the row put after boot; put the row only when the life returns (the put in the step loop); per-tag ids
// (`refused:first`, not `end:first`).
it.effect(
  "O1 pinned: two holds cut in a row, each failing typed when it runs again: after the next wakes the stream holds one refused for each, and nothing else",
  () =>
    // pinned: a recovered step that fails typed, at two boots in a row; O1's scripts draw it, this run holds it every time.
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });
      const name = "p:0";

      yield* w.start(PLACE, showerCall(name));
      yield* w.cut(PLACE, name, "first", true);
      yield* w.cut(PLACE, name, "second", true);
      yield* drain(w);

      expect(
        (yield* w.entries(streamOf(name))).map((entry) => entry.id),
        "one refused for each",
      ).toEqual([idOf("first"), idOf("second")]);
      expect(
        w.outputs.map((one) => [one.id, one.answer]),
        "each end appended once",
      ).toEqual([
        [idOf("first"), "Placed"],
        [idOf("second"), "Placed"],
      ]);
    }).pipe(Effect.scoped),
);

// O3, pinned: a `refused` kept with its answer lost (ticket 3360) ends the life before the row is put, so the next boot's catch-up appends a
// `shown` for the same step. Both go under `end:<id>`, so the Ledger answers that `shown` `IdReused`: the step keeps its one entry, the
// `refused`, and the row moves on. This replaces the old bound, a `shown` after the `refused`. Plants: per-tag ids (two entries, red on the
// ids); treat `IdReused` as a defect (red: an `exited` fact); treat `IdReused` as `ProgramUnavailable` (red: the row never moves, so every
// wake tries again and the log grows past `["lost", "IdReused"]`).
it.effect(
  "O3 pinned: a refused kept with its answer lost stays the step's one entry after any number of wakes; the catch-up's shown is IdReused; a page that sent the press keeps the refusal and waits on nothing",
  () =>
    // pinned: the case ticket 3360 names; O2's property with (r) draws the general one.
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });
      const name = "p:0";
      const body = Fail.make({});

      yield* w.start(PLACE, showerCall(name));
      yield* w.arm(PLACE, { _tag: "Outputs", at: 0, how: "lose" });
      yield* Effect.orDie(w.append(name, body, "failed"));
      yield* w.deliver();
      yield* drain(w);
      yield* drain(w);

      const entries = yield* w.entries(streamOf(name));
      let seen: Page<unknown, typeof view.data.Type> = sent(page(), {
        id: DeliveryId.make("failed"),
        input: body,
        body,
      });

      for (const entry of entries) {
        seen = heard(seen, Result.getOrThrow(decode(entry.body)));
      }

      expect(
        entries.map((entry) => [entry.id, entry.type]),
        "the refused alone",
      ).toEqual([[idOf("failed"), "refused"]]);
      expect(
        w.outputs.filter((one) => one.id === idOf("failed")).map((one) => one.answer),
        "the refused lost, the catch-up's shown IdReused, and nothing after",
      ).toEqual(["lost", "IdReused"]);
      expect(
        (yield* w.facts(name)).filter((fact) => fact._tag === "exited"),
        "still live",
      ).toEqual([]);
      expect(yield* w.rows(PLACE), "still hosted").toHaveLength(1);
      expect(seen.waiting, "nothing waits").toEqual([]);
      expect(
        Option.map(seen.refusal, (refusal) => refusal.error),
        "the page keeps the refusal",
      ).toEqual(Option.some("Refused"));
    }).pipe(Effect.scoped),
);

// O2. Plants: per-tag ids (red on (r): a kept `refused` gets a second `shown`); no `catchUp`; `catchUp` from the Model's cursor instead of the row's (the gap is always empty); put the row's cursor before the
// writes. A timer's end lost in a gap is not caught up (the gap is counted in inbox revisions, and no page waits on a timer), so the page
// presses once more after the drain, as a page that opens presses refresh, and the data is read after that press.
it.effect.prop(
  "O2 property: with any fault on the output stream or any Ledger call, after a final drain a page that sent every press and heard every entry of the stream in order has no waiting press, its data is the output of the final Model, no add is named by a refused, every entry decodes, and every process stays live",
  { script: troubled },
  ({ script }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* startAll(w, script, "shower");

      const folds = yield* play(w, script);

      yield* drain(w);
      yield* w.disarm(PLACE);

      // Before the last press: when every timer's end is on the stream, the newest `shown` already holds the final Model, catch-ups included.
      for (const [name, fold] of folds) {
        const entries = yield* w.entries(streamOf(name));
        const shown = entries.flatMap((entry) => {
          const read = decode(entry.body);

          return Result.isSuccess(read) && read.success._tag === "shown" ? [read.success] : [];
        });
        const timers = entries.map(answerOf).filter((id) => id.startsWith("timer:")).length;
        const newest = shown.at(-1);

        if (
          newest !== undefined &&
          timers === fold.presses.filter((press) => press.message === "arm").length
        ) {
          expect(
            { total: newest.value.total, fired: newest.value.fired },
            `${name}: the newest shown is the Model's output`,
          ).toEqual({
            total: fold.presses.reduce(
              (sum, press) => sum + (press.message === "add" ? press.value : 0),
              0,
            ),
            fired: timers,
          });
        }
      }

      for (const [name, fold] of folds) {
        const last = `last-${name.replace(":", "-")}`;
        const body = Add.make({ n: 0 });

        yield* Effect.orDie(w.append(name, body, last));
        fold.presses.push({ id: last, message: "add", value: 0, same: false, fails: false, body });
      }

      yield* w.guarded(PLACE, w.deliver());
      yield* drain(w);

      for (const [name, fold] of folds) {
        const entries = yield* w.entries(streamOf(name));
        let seen: Page<unknown, typeof view.data.Type> = page();

        for (const press of fold.presses) {
          seen = sent(seen, { id: DeliveryId.make(press.id), input: press.body, body: press.body });
        }

        for (const entry of entries) {
          const read = decode(entry.body);

          expect(Result.isSuccess(read), `${name}: every entry decodes`).toBe(true);

          if (Result.isSuccess(read)) {
            seen = heard(seen, read.success);

            if (read.success._tag === "refused") {
              const named = read.success.answers;

              expect(
                fold.presses.find((press) => press.id === named)?.message,
                `${name}: no add is refused`,
              ).not.toBe("add");
            }
          }
        }

        // One id per step: no delivery id is named by two entries (timers included), and each entry is kept under `end:<the last id it names>`.
        const named = new Map<string, number>();

        for (const entry of entries) {
          const read = Result.getOrThrow(decode(entry.body));
          const ids = read._tag === "refused" ? [read.answers] : read.answers;

          for (const id of ids) {
            named.set(id, (named.get(id) ?? 0) + 1);
          }

          expect(entry.id, `${name}: the entry is kept under the last id it names`).toBe(
            idOf(ids.at(-1) ?? ""),
          );
        }

        expect(
          [...named].filter(([, count]) => count > 1).map(([id]) => id),
          `${name}: no step has two entries`,
        ).toEqual([]);

        const total = fold.presses.reduce(
          (sum, press) => sum + (press.message === "add" ? press.value : 0),
          0,
        );
        const fired = fold.presses.filter((press) => press.message === "arm").length;

        expect(
          seen.waiting.map((press) => press.id),
          `${name}: no press waits`,
        ).toEqual([]);
        expect(
          Option.map(seen.data, (data) => ({
            total: data.total,
            fired: data.fired,
            at: DateTime.toEpochMillis(data.at),
            pad: data.pad,
          })),
          `${name}: the data is the final Model's output`,
        ).toEqual(Option.some({ total, fired, at: total, pad: "" }));
        expect(
          (yield* w.facts(name)).filter((fact) => fact._tag === "exited"),
          `${name}: still live`,
        ).toEqual([]);
      }
    }).pipe(Effect.scoped),
  check(60),
);

// O3. Plant: treat `IdReused` on an output append as a defect (red: an exited fact). The row's cursor is put after each step's ends, so a gap
// is one step: the same body resent gets the first answer, and a body that differs, the step's `shown` again after a timer moved the Model,
// gets IdReused.
// Both cases run every time. Plant: the catch-up shows `total + 1` (red on the same-body case: IdReused, not the first answer).
for (const reused of [false, true]) {
  it.effect(
    `O3 scenario: an output append kept and its answer lost as Unreachable: the next wake's catch-up gets the first answer when it resends the same body, or IdReused when the Model moved since; the process stays live and the stream holds one entry under each id (${reused ? "the Model moved" : "the same body"})`,
    () =>
      // scenario: the id rule has two cases, one fixed run each: an add's own shown lost (the same body), and an `arm 0` whose timer's shown is
      // lost after the arm's own was kept (the catch-up's shown of the arm holds the fired timer).
      Effect.gen(function* () {
        const w = yield* world({ settings: SETTINGS });
        const name = "p:0";

        yield* w.start(PLACE, showerCall(name));
        yield* w.arm(PLACE, { _tag: "Outputs", at: reused ? 1 : 0, how: "lose" });
        yield* Effect.orDie(
          w.append(name, reused ? Arm.make({ after: 0 }) : Add.make({ n: 1 }), "press"),
        );
        yield* w.deliver();
        yield* drain(w);

        const entries = yield* w.entries(streamOf(name));
        const answers = (id: string) =>
          w.outputs.filter((one) => one.id === id).map((one) => one.answer);

        expect(answers(idOf("press")), "the press, lost or kept, then caught up").toEqual(
          reused ? ["Placed", "IdReused"] : ["lost", "Placed"],
        );
        expect(
          entries.map((entry) => entry.id).filter((id) => id === idOf("press")),
          "one entry under the press's id",
        ).toHaveLength(1);
        expect(entries.length, "one entry per step").toBe(reused ? 2 : 1);
        expect(
          (yield* w.facts(name)).filter((fact) => fact._tag === "exited"),
          "still live",
        ).toEqual([]);
        expect(yield* w.rows(PLACE), "still hosted").toHaveLength(1);
      }).pipe(Effect.scoped),
  );
}

// O4. Plant: map every refusal of an output append to `ProgramUnavailable` (red: the row stays, retried every `retry`).
it.effect.prop(
  "O4 property: an output append the Ledger refuses, by an app's admission or as TooBig: one exited fact with the pid and the refusal's class, the row deleted, no retry alarm left, and no entry under that step's id",
  { kind: pick(["AdmissionRefused", "TooBig"] as const), before: between(0, 3) },
  ({ kind, before }) =>
    Effect.gen(function* () {
      const w = yield* world({
        settings: SETTINGS,
        ...(kind === "AdmissionRefused" ? { refuseOutputs: true } : { bytes: 20_000 }),
      });
      const name = "p:0";
      const started = yield* w.start(PLACE, showerCall(name));
      // An admission refuses the first output, so the first press is the one; TooBig refuses only the padded one.
      const fine = kind === "TooBig" ? before : 0;

      for (let index = 0; index < fine; index += 1) {
        yield* Effect.orDie(w.append(name, Add.make({ n: index + 1 }), `fine-${index}`));
        yield* w.deliver();
      }

      const killer = kind === "TooBig" ? Pad.make({ n: 30_000 }) : Add.make({ n: 1 });

      yield* Effect.orDie(w.append(name, killer, "killer"));
      yield* w.deliver();

      const after = (yield* w.at(PLACE)).alarms.length;

      yield* drain(w);

      const exited = (yield* w.facts(name)).filter((fact) => fact._tag === "exited");
      const entries = yield* w.entries(streamOf(name));

      expect(exited, "one exited fact with the pid and the refusal's class").toEqual([
        {
          _tag: "exited",
          pid: started._tag === "started" ? started.pid : "",
          reason: { _tag: "defect", class: kind },
        },
      ]);
      expect(yield* w.rows(PLACE), "the row is gone").toEqual([]);
      expect((yield* w.at(PLACE)).alarm, "no alarm is left").toBeUndefined();
      expect((yield* w.at(PLACE)).alarms.slice(after), "and no wake set one again").toEqual([]);
      expect(
        entries.map((entry) => entry.id),
        "no entry under that step's id, the ones before it kept",
      ).toEqual(Array.from({ length: fine }, (_, index) => idOf(`fine-${index}`)));
    }).pipe(Effect.scoped),
  check(20),
);

/** How many reports the app's `ErrorReporter` should hear for these fails: each fresh error once, and the one kept error object once. */
const reportsOf = (presses: ReadonlyArray<Pressed>): number => {
  const fails = presses.filter((press) => press.fails);

  return fails.filter((press) => !press.same).length + (fails.some((press) => press.same) ? 1 : 0);
};

/** The typed failures of the counter's body the app's `ErrorReporter` heard. */
const refusedHeard = (w: World): number =>
  w.heard.filter((cause) => Predicate.isTagged(Cause.squash(cause), "Refused")).length;

// O6. Plants: write `refused` for every program (a counter's stream holds its refusals); skip the report when an entry is written.
it.effect.prop(
  "O6 property: a program with no outputs run through any script, fail included, leaves its output stream empty, and its typed failures still reach the ErrorReporter once each",
  { script: scripts },
  ({ script }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* startAll(w, script, "counter");

      const folds = yield* play(w, script);

      yield* drain(w);

      for (const name of folds.keys()) {
        expect(yield* w.entries(streamOf(name)), `${name}: no output entry`).toEqual([]);
      }

      expect(refusedHeard(w), "each typed failure reported once").toBe(
        reportsOf([...folds.values()].flatMap((fold) => fold.presses)),
      );
    }).pipe(Effect.scoped),
  check(30),
);

// O7. Plants: write a `refused` entry only for an error object not seen before, as a writer fed by a reporter would, the seen set kept per
// life, or per Ledger (red on the second of the two `same` fails every run ends with: one error object per world).
/** O7 over one script: each typed failure is on its process's stream as one `refused`, in order, and reaches the reporter once. */
const reportedOnce = (script: Script) =>
  Effect.gen(function* () {
    const w = yield* world({ settings: SETTINGS });

    yield* startAll(w, script, "shower");

    const folds = yield* play(w, script);

    // Two fails with the world's one error object, to one process, each in its own wake: the same object fails twice in every run.
    for (const id of ["same-1", "same-2"]) {
      const body = Fail.make({ same: true });

      yield* Effect.orDie(w.append("p:0", body, id));
      folds
        .get("p:0")
        ?.presses.push({ id, message: "fail", value: 0, same: true, fails: true, body });
      yield* w.guarded(PLACE, w.deliver());
    }

    yield* drain(w);

    for (const [name, fold] of folds) {
      const refused = (yield* w.entries(streamOf(name)))
        .filter((entry) => entry.type === "refused")
        .map(answerOf);

      expect(refused, `${name}: one refused per step that failed typed, in order`).toEqual(
        fold.presses.filter((press) => press.fails).map((press) => press.id),
      );
    }

    expect(refusedHeard(w), "each typed failure reported once").toBe(
      reportsOf([...folds.values()].flatMap((fold) => fold.presses)),
    );
  }).pipe(Effect.scoped);

it.effect.prop(
  "O7 property: with no output faults, each typed failure on a shower reaches the app's ErrorReporter once and is on its stream as one refused naming its press, the same error object failing twice included",
  { script: scripts },
  ({ script }) => reportedOnce(script),
  check(30),
);

/**
 * Hashes made slow by `millis` of real time for the scope, as a busy machine's crypto threads make them: a delivery id too long for a plain
 * key is hashed with WebCrypto, off the main thread, so a wake waits on the clock of the machine, not on Effect's.
 */
const slowHashes = (millis: number) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const subtle = globalThis.crypto.subtle;
      const digest = subtle.digest;

      subtle.digest = (algorithm, data) =>
        new Promise((resolve) => setTimeout(resolve, millis)).then(() =>
          digest.call(subtle, algorithm, data),
        );

      return { subtle, digest };
    }),
    ({ subtle, digest }) =>
      Effect.sync(() => {
        subtle.digest = digest;
      }),
  );

/** A drawn id of 251 characters: the key of a tool use under it, `tool-<n>:<id>`, is past 255, so it is hashed. */
const LONG =
  "yEAd8e9XsZBF:DFN.8.2_9t4XHlw8FS9GRLnCM_0K8E9DckRFN9Aq8m7BBQ-J_6DENqDaC.jCWBOaoIA8EF6ycEsFcWGnLLCytooWFUD27A9..w-3Y2A79Ob1OuF59zTBAIoqA-GBjw3EE5WQJ828rE9WkQK_Yn5cdm8vDHXGd3KlCAPTCH2jKEUCwZY-VFzynPRlqM87pykGcgB-B94RvG9IEmDPA0pMZJ2AR2FrCyCD7DAs9cGADFXI_g";

// The O7 property's shrunk case from a run under load (seed 214601, run 16): a quiet `arm` under a long id runs in the cut's wake, before the
// hold, and waits on its key's hash. The cut once counted 2,000 yields for the hold and gave up while the hash was still on its thread.
it.effect(
  "O7: a cut whose wake first waits on a slow hash still reaches its hold, and the failure is on the stream once",
  () =>
    Effect.gen(function* () {
      yield* slowHashes(20);
      yield* reportedOnce({
        hosted: 3,
        moves: [
          { _tag: "append", to: 0, message: "arm", value: 2192, same: true, quiet: true, id: LONG },
          { _tag: "cut", to: 2, id: `cut-${LONG.slice(4)}`, fails: true },
        ],
      });
    }).pipe(Effect.scoped),
);

it.effect.prop(
  "D3 property: the host writes the confirmed request before the local answer dies",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const w = yield* world({ settings: SETTINGS });
        const name = "p:0";
        const id = "press-" + n;
        yield* w.start(PLACE, { ...counterCall(name), program: "delayed" });
        yield* Effect.orDie(w.append(name, Add.make({ n }), id));
        yield* w.deliver();
        expect((yield* w.facts(name)).filter((fact) => fact._tag === "exited")).toHaveLength(1);
        const entries = yield* w.entries(streamOf(name));
        expect(entries.map((entry) => entry.id)).toEqual([idOf(id)]);
        expect(entries[0]?.body).toEqual({ _tag: "shown", answers: [id], value: n });
      }),
    ),
  check(10),
);

it.effect.prop(
  "N10 property: the runner keeps the final output before normal exit across cuts and lost replies",
  { n: between(1, 999), before: between(0, 3), suffix: between(0, 2) },
  ({ n, before, suffix }) =>
    Effect.gen(function* () {
      for (const source of ["press", "local", "timer"] as const) {
        for (const how of ["silent", "plain", "lose", "hold", "refused"] as const) {
          if (how === "refused" && source !== "press") continue;
          const name = "p:0";
          const w = yield* world({
            settings: SETTINGS,
            programs: [finishing(source, how !== "silent")],
            refuseOutputs: how === "refused",
          });
          const started = yield* w.start(PLACE, { ...counterCall(name), program: "finishing" });
          const prefix = how === "refused" ? 0 : before;
          const last = prefix + (source === "press" ? 0 : 1);
          if (how === "lose" || how === "hold")
            yield* w.arm(PLACE, { _tag: "Outputs", at: last, how });
          for (let i = 0; i < prefix; i++) yield* w.append(name, Add.make({ n: 0 }), "prefix-" + i);
          yield* w.append(name, Add.make({ n }), "press");
          if (source !== "timer") {
            for (let i = 0; i < (how === "plain" ? 2 : suffix); i++)
              yield* w.append(name, Add.make({ n: 0 }), "suffix-" + i);
          }
          yield* w.guarded(PLACE, w.deliver());
          if (source === "timer") {
            yield* TestClock.adjust(100);
            yield* w.guarded(PLACE, w.alarm(PLACE));
          }
          if (how === "lose" || how === "hold") {
            expect((yield* w.facts(name)).map((f) => f._tag)).toEqual(["started"]);
            yield* w.reset(PLACE);
          }
          yield* w.ring(PLACE);
          expect(w.lab.runs).toHaveLength(last + 1);
          const id = w.lab.runs[last];
          if (!id) return yield* Effect.die("no final step");
          const entries = yield* w.entries(streamOf(name));
          if (how === "silent" || how === "refused") expect(entries).toEqual([]);
          else {
            expect(entries).toHaveLength(last + 1);
            expect(entries.at(-1)).toMatchObject({
              id: idOf(id),
              body: { _tag: "shown", answers: [id], value: n + 1 },
            });
            const facts = yield* w.entries("processes/" + name);
            expect(entries.at(-1)?.position).toBeLessThan(facts.at(-1)?.position ?? 0);
          }
          expect((yield* w.facts(name)).filter((f) => f._tag === "exited")).toEqual([
            {
              _tag: "exited",
              pid: started._tag === "started" ? started.pid : "",
              reason:
                how === "refused"
                  ? { _tag: "defect", class: "AdmissionRefused" }
                  : { _tag: "normal" },
            },
          ]);
          expect(yield* w.rows(PLACE)).toEqual([]);
          expect((yield* w.at(PLACE)).alarm).toBeUndefined();
        }
      }
    }).pipe(Effect.scoped),
  check(5),
);

it.effect.prop(
  "N10 property: a typed replay failure keeps the final shown entry and normal exit",
  { n: between(1, 999), extra: between(1, 999) },
  ({ n, extra }) =>
    Effect.gen(function* () {
      const steps: string[] = [];
      const total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
      const program = Program.make("finishing").pipe(
        Program.inputs(Add, function* (message) {
          steps.push((yield* Program.Step).id);
          yield* total.set(message.n);
          if (steps.length > 1) return yield* Effect.fail("retry failed");
          yield* Process.finish;
        }),
        Program.outputs(Schema.Int, function* () {
          return yield* total;
        }),
      );
      const w = yield* world({ settings: SETTINGS, programs: [program] });
      const name = "p:0";
      const started = yield* w.start(PLACE, { ...counterCall(name), program: "finishing" });
      yield* w.arm(PLACE, { _tag: "LoseConfirmation" });
      yield* w.append(name, Add.make({ n }), "final");
      yield* w.append(name, Add.make({ n: extra }), "suffix");
      yield* w.deliver();
      expect(steps).toEqual(["final"]);
      expect(yield* w.entries(streamOf(name))).toEqual([]);
      yield* w.reset(PLACE);
      yield* w.ring(PLACE);
      expect(steps).toEqual(["final", "final"]);
      const entries = yield* w.entries(streamOf(name));
      expect(entries.map((e) => e.body)).toEqual([{ _tag: "shown", answers: ["final"], value: n }]);
      expect(entries[0]?.id).toBe(idOf("final"));
      expect((yield* w.facts(name)).filter((f) => f._tag === "exited")).toEqual([
        {
          _tag: "exited",
          pid: started._tag === "started" ? started.pid : "",
          reason: { _tag: "normal" },
        },
      ]);
      expect(yield* w.rows(PLACE)).toEqual([]);
    }).pipe(Effect.scoped),
  check(5),
);

it.effect.prop(
  "S8 a sleeping reader skips addressed mail, including during output catch-up",
  { count: between(1, 8) },
  ({ count }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: { ...SETTINGS, batch: 2 } });
      const name = "p:0";
      const stream = "inbox/" + name;
      const start = yield* w.start(PLACE, showerCall(name));
      if (start._tag !== "started") return yield* Effect.die("missing start");
      const id = crypto.randomUUID();
      const registration = {
        id,
        process: name,
        journal: name + "#" + id,
        program: "shower",
        place: PLACE,
      };
      for (const body of [
        { _tag: "exited", pid: start.pid, reason: { _tag: "normal" } },
        {
          ...registration,
          _tag: "starting",
          room: "room",
          shutdown: 1,
          request: JSON.stringify(["app", "other"]),
        },
        { ...registration, _tag: "started", pid: crypto.randomUUID() },
      ])
        yield* w.raw.append("processes/" + name, EntryId.make(body._tag), {
          type: body._tag,
          body,
        });
      const foreign = (n: number) =>
        w.raw.append(stream, EntryId.make("foreign" + n), {
          type: "addressed",
          body: {
            to: { name, id, room: "room", computer: PLACE },
            send: { issuer: crypto.randomUUID(), local: "a" },
            senders: [{}],
            message: Add.make({ n }),
          },
        });
      for (let i = 0; i < count; i++) yield* foreign(i);
      yield* w.woken(PLACE, stream);
      for (let i = 2; i < count; i += 2) yield* w.alarm(PLACE);
      expect(yield* w.rows(PLACE)).toMatchObject([{ cursor: count }]);
      expect(yield* w.entries(streamOf(name))).toEqual([]);
      yield* w.reset(PLACE);
      yield* foreign(count);
      yield* w.arm(PLACE, { _tag: "Outputs", at: 0, how: "Unreachable" });
      yield* w.append(name, Add.make({ n: count }), "tail");
      yield* w.woken(PLACE, stream);
      yield* w.reset(PLACE);
      yield* drain(w);
      expect((yield* w.entries(streamOf(name))).map((e) => e.body)).toMatchObject([
        { answers: ["tail"] },
      ]);
      expect(yield* w.rows(PLACE)).toMatchObject([{ cursor: count + 2 }]);
      const trace = tracing();
      for (let i = 1; i <= 5; i++) yield* foreign(count + i);
      yield* w.append(name, Add.make({ n: count }), "next");
      for (const cursor of [2, 4, 6]) {
        yield* w.reset(PLACE);
        yield* (cursor === 2 ? w.woken(PLACE, stream) : w.alarm(PLACE)).pipe(
          Effect.withTracer(trace.tracer),
        );
        expect(yield* w.rows(PLACE)).toMatchObject([{ cursor: count + 2 + cursor }]);
        if (cursor < 6) expect((yield* w.at(PLACE)).alarm).toBe(yield* Clock.currentTimeMillis);
      }
      expect(
        trace
          .spans()
          .filter((span) => span.name === "program.cloudflare.wake")
          .map((span) => span.attributes.get("kalfa.program.cloudflare.taken")),
      ).toEqual([0, 0, 1]);
      expect((yield* w.entries(streamOf(name))).map((e) => e.id)).toEqual([
        idOf("tail"),
        idOf("next"),
      ]);
    }).pipe(Effect.scoped),
  check(5),
);
