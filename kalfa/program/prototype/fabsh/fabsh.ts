// PROTOTYPE, throwaway, never merged. fabsh as a program, in variant A: declared with `Program.make`, given its handlers
// with `toLayer`. Its handlers stay thin: `parse` and `check` are the domain logic, and they read declarations only.
// On a good line it starts the flow (a fake here: it keeps the flow's data in a state and runs nothing).
import { Effect, Schema } from "effect";
import { Process, State } from "../../src/index.ts";
import * as Input from "../input.ts";
import * as Program from "../variant-a-program.ts";
import { check, type Flow } from "./check.ts";
import { Programs } from "./declarations.ts";
import { parse, type Problem } from "./parse.ts";

// ── what reaches fabsh ─────────────────────────────────────────────────────

export const Line = Input.make("line", { text: Schema.String, from: Schema.String });

// ── what fabsh keeps and shows ─────────────────────────────────────────────

const Said = Schema.Struct({
  span: Schema.Tuple([Schema.Finite, Schema.Finite]),
  message: Schema.String,
  expected: Schema.String,
  found: Schema.String,
});

export const Entry = Schema.Struct({
  text: Schema.String,
  from: Schema.String,
  ok: Schema.Boolean,
  problems: Schema.Array(Said),
  warnings: Schema.Array(Said),
  flow: Schema.NullOr(Schema.String),
});

export const Started = Schema.Struct({
  name: Schema.String,
  status: Schema.Literals(["running", "ended"]),
  data: Schema.Unknown,
});

const History = State.make("history", {
  schema: Schema.Array(Entry),
  defaultValue: (): ReadonlyArray<typeof Entry.Type> => [],
});
const Flows = State.make("flows", {
  schema: Schema.Array(Started),
  defaultValue: (): ReadonlyArray<typeof Started.Type> => [],
});

// ── the program ────────────────────────────────────────────────────────────

export const Fabsh = Program.make("fabsh", {
  args: Schema.Struct({}),
  inputs: [Line, Process.Down],
  outputs: { history: History, flows: Flows },
});

/** The pure part: a line's text and the known programs, to a flow or to problems. */
export const compile = (text: string, programs: Programs["Service"]) => {
  const parsed = parse(text);
  if (parsed._tag === "failed") {
    return { _tag: "problems" as const, problems: parsed.problems, warnings: [] as ReadonlyArray<Problem> };
  }
  return check(parsed.line, programs);
};

export const fabsh = Fabsh.toLayer(
  Effect.gen(function* () {
    const programs = yield* Programs; // setup reads a service only

    return Fabsh.of({
      line: Effect.fn(function* ({ text, from }) {
        const result = compile(text, programs);
        const flows = yield* Flows;
        const name = result._tag === "ok" ? `flow-${flows.length + 1}` : null;
        yield* History.update((h) => [
          ...h,
          {
            text,
            from,
            ok: result._tag === "ok",
            problems: result._tag === "ok" ? [] : [...result.problems],
            warnings: [...result.warnings],
            flow: name,
          },
        ]);
        if (result._tag === "ok" && name !== null) {
          yield* Flows.update((f) => [...f, { name, status: "running" as const, data: result.flow satisfies Flow }]);
        }
      }),
      down: ({ process }) =>
        Flows.update((f) => f.map((x) => (x.name === process ? { ...x, status: "ended" as const } : x))),
    });
  }),
);
