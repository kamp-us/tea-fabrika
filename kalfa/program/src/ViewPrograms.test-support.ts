// What the view laws share: (a) the made-up programs a view is defined over, their inputs of every kind the plan names (no field, an `Int`, a
// `String`, a `DateTimeUtc`, an optional field only, an input made by a class, with and without `Process.Timeout` and `Process.Down` listed), an
// output with a `DateTimeUtc` so its JSON form differs from its value, and the small tools the laws draw with. The package names no app's
// words, so every program here is made up.
import { Arbitrary, DateTime, Effect, Schedule, Schema } from "effect";

import { Process, Program, State } from "./index.ts";
import { between, pick } from "./laws/support.test-support.ts";

export { between, pick };

/** The shared seed: a fixed seed makes a red run repeat. */
const SEED = 322501;

/** The options of a property that draws `runs` cases from the shared seed. */
export const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

// ---- (a) the inputs

/** No field. */
export const Refresh = Schema.TaggedStruct("refresh", {});

/** No field. */
const Clear = Schema.TaggedStruct("clear", {});

/** No field, made by a class: decoding `{ _tag }` gives an instance, which a plain object is not. */
export class Toggle extends Schema.TaggedClass<Toggle, { readonly brand: unique symbol }>()(
  "toggle",
  {},
) {}

/** An `Int` field. */
export const Open = Schema.TaggedStruct("open", { issue: Schema.Int });

/** A `String` field. */
const Rename = Schema.TaggedStruct("rename", { title: Schema.String });

/** A `DateTimeUtc` field: its JSON form is text. */
export const Snooze = Schema.TaggedStruct("snooze", { until: Schema.DateTimeUtc });

/** An optional field only: it carries data when given, so no key names it. */
const Filter = Schema.TaggedStruct("filter", { word: Schema.optionalKey(Schema.String) });

/** The tags of the inputs that carry no data. */
export const KEYED_TAGS = ["refresh", "clear", "toggle"] as const;

export type KeyedTag = (typeof KEYED_TAGS)[number];

// ---- (a) the output

/** What every program here shows: columns of issue numbers, and when it was drawn, a `DateTimeUtc`, so the JSON form is not the value. */
export const Board = Schema.Struct({
  columns: Schema.Array(Schema.Struct({ name: Schema.String, issues: Schema.Array(Schema.Int) })),
  drawn: Schema.DateTimeUtc,
});

export type Board = typeof Board.Type;

/** The JSON form of a board, as a `shown` entry holds it. */
export const boardJson = Schema.encodeSync(Schema.toCodecJson(Board));

/** A drawn board. */
export const boards: Arbitrary.Arbitrary<Board> = Arbitrary.schema(Board);

/** What every program here shows: the board it keeps, empty until a step writes one. */
const Shown = State.make("shown", {
  schema: Board,
  defaultValue: (): Board => ({ columns: [], drawn: DateTime.makeUnsafe(0) }),
});

/** The outputs body of every program here: the board it keeps. */
export const shown = function* () {
  return yield* Shown;
};

// ---- (a) the programs

/** Every own input, none of them a timer's or a monitor's. */
export const BoardInputs = Schema.Union([Refresh, Clear, Toggle, Open, Rename, Snooze, Filter]);

/** A program that reads every kind of own input and lists no timer and no monitor. */
export const board = Program.make("board").pipe(
  Program.inputs(BoardInputs, () => Effect.void),
  Program.outputs(Board, shown),
);

/** Some own inputs, and the timer's and the monitor's messages. */
const WatchInputs = Schema.Union([Refresh, Open, Snooze, Process.Timeout, Process.Down]);

/** A program that lists `Process.Timeout` and `Process.Down` among its inputs. */
export const watch = Program.make("watch").pipe(
  Program.inputs(WatchInputs, () => Effect.void),
  Program.outputs(Board, shown),
);

/** A program that shows but reads no input. */
export const quiet = Program.make("quiet").pipe(Program.outputs(Board, shown));

/** A supervised board, named `board` too, made from the same program. */
export const supervisedBoard = Program.supervise(board, { restart: Schedule.recurs(1) });

/** Another program named `board`, with other inputs: listing it beside `board` makes two programs of one name. */
export const otherBoard = Program.make("board").pipe(
  Program.inputs(Schema.Union([Rename, Clear]), () => Effect.void),
  Program.outputs(Board, shown),
);

/** The programs a law may list, with the schema of what each reads, or none. */
export const PROGRAMS = [
  { name: "board", program: board, inputs: BoardInputs },
  { name: "watch", program: watch, inputs: WatchInputs },
  { name: "quiet", program: quiet, inputs: undefined },
] as const;

export type ListedName = (typeof PROGRAMS)[number]["name"];

/** A drawn delivery id. */
export const deliveryIds: Arbitrary.Arbitrary<Program.DeliveryId> = Arbitrary.all({
  kind: pick(["page", "other", "timer"] as const),
  n: between(0, 9999),
}).pipe(
  Arbitrary.map(({ kind, n }) =>
    Program.DeliveryId.make(kind === "timer" ? `timer:r-${n}` : `${kind}-${n}`),
  ),
);
