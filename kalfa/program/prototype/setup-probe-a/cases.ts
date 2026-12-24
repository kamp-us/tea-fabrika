// The cases V3, V4, N1 to N9 for every form, on one small declaration. Each bad program is what an untyped caller could write.
import { Program, State } from "@kalfa/program";
import { Context, Effect, Layer, Result, Schema } from "effect";

import {
  type decl as Decl,
  decl,
  implementEach,
  implementGiven,
  implementNames,
  implementOf,
  implementTable,
  privately,
} from "./lib.ts";
import { type Lives, runLives } from "./run.ts";

const box = {
  role: "box",
  path: [],
  operation: "get",
  version: "1",
  input: Schema.Struct({}),
  answer: Schema.Int,
  events: {},
} as const;
class Box extends Context.Service<Box, Program.Provider<typeof box>>()("probe-a/box") {}
class Hidden extends Context.Service<Hidden, number>()("probe-a/hidden") {}
const Num = Schema.Struct({ n: Schema.Int }).annotate({ actions: [] });
const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });

const spec = {
  args: {},
  inputs: { first: Num, second: Num },
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Box, contract: box }],
};
const pair = () => Program.make("pair", spec);
const wide = () => Program.make("pair", { ...spec, inputs: { ...spec.inputs, third: Num } });
const shown = () =>
  Program.make("shown", {
    ...spec,
    inputs: { outputs: Num, second: Num },
    outputs: { total: Schema.Int },
  });

type Counts = { setup: number; handler: number; service: number; table: number };
/** One handler, from what setup made. Anything else stands for a wrong value at that name. */
type Entry = "handler" | "number" | "hidden";
type Names = Readonly<Record<string, Entry>>;
export interface Case {
  readonly declaration: () => any;
  /** What the author's table holds. */
  readonly table: Names;
  /** The table a second path of setup returns. That path is the one taken when the program runs. */
  readonly second?: Names;
  /** The table belongs to another declaration with the same name and fields. */
  readonly other?: true;
  /** The code was written, and checked, for this declaration. */
  readonly checkedFor?: () => any;
  readonly also?: ReadonlyArray<"init" | "outputs" | "timeout">;
}

const good = { first: "handler", second: "handler" } as const;
const computed = "sec" + "ond";
export const cases: Record<string, Case> = {
  "V3 one closure for both": { declaration: pair, table: good },
  "V4 an input named outputs": {
    declaration: shown,
    table: { outputs: "handler", second: "handler" },
    also: ["outputs"],
  },
  "N1 missing": { declaration: pair, table: { first: "handler" } },
  "N2 one too many": { declaration: pair, table: { ...good, extra: "handler" } },
  "N3 not a function": { declaration: pair, table: { first: "handler", second: "number" } },
  "N4 second path, good": {
    declaration: pair,
    table: good,
    second: { second: "handler", first: "handler" },
  },
  "N4 second path, bad": { declaration: pair, table: good, second: { first: "handler" } },
  "N5 spread and computed, good": {
    declaration: pair,
    table: { ...{ first: "handler" as const }, [computed]: "handler" },
  },
  "N5 spread and computed, bad": {
    declaration: pair,
    table: { ...{ first: "handler" as const }, [computed + "s"]: "handler" },
  },
  "N6 another declaration": { declaration: pair, table: good, other: true },
  "N7 undeclared service": { declaration: pair, table: { first: "handler", second: "hidden" } },
  "N9 checked and loaded differ": { declaration: wide, checkedFor: pair, table: good },
  "E1 with an init": { declaration: pair, table: good, also: ["init"] },
};

interface Use {
  readonly bump: () => Effect.Effect<void, never, any>;
  readonly path: number;
}

/** Writes a case in one form. `setup` holds one private closure, `bump`, which every handler uses. */
const write = (counts: Counts, heard: Array<unknown>) => {
  const setup = Effect.sync((): Use => {
    counts.setup++;
    let hits = 0;
    return {
      path: 2,
      bump: () =>
        Effect.gen(function* () {
          heard.push("closure " + ++hits);
          yield* (yield* Box).call({});
          yield* Total.update((total) => total + 1);
        }),
    };
  });
  const handler = (name: string, entry: Entry, use: () => Effect.Effect<Use, never, any>): any =>
    entry === "number"
      ? 42
      : () =>
          Effect.gen(function* () {
            counts.handler++;
            heard.push(name);
            if (entry === "hidden") heard.push(yield* Hidden);
            const { bump } = yield* use();
            yield* bump();
          });
  /** Today's record, with each handler finding `use` in its own way. */
  const record = (names: Names, also: Case["also"], use: () => Effect.Effect<Use, never, any>) => ({
    inputs: Object.fromEntries(
      Object.entries(names).map(([name, entry]) => [name, handler(name, entry, use)]),
    ),
    ...(also?.includes("outputs") && { outputs: () => Effect.map(Total, (total) => ({ total })) }),
    ...(also?.includes("init") && {
      init: () => Effect.sync(() => heard.push("init")).pipe(Effect.andThen(Total.set(100))),
    }),
  });
  const mapped = (names: Names, also: Case["also"], wrap: (make: (use: Use) => any) => any) => {
    const blank = record(names, also, () => Effect.die("unused"));
    const each = (from: object, pick: (made: any) => any) =>
      Object.fromEntries(
        Object.entries(from).map(([key, value]) => [
          key,
          typeof value === "function"
            ? wrap((use) => pick(record(names, also, () => Effect.succeed(use)))[key])
            : value,
        ]),
      );
    const { inputs, ...rest } = blank;
    return { ...each(rest, (made) => made), inputs: each(inputs, (made) => made.inputs) };
  };
  return { setup, record, mapped };
};

export const forms = ["today", "of", "names", "table", "given", "each", "yield"] as const;
export type Form = (typeof forms)[number];

/** `declaration` is the one loaded. `entry` names are the author's. */
const implementAs = (
  form: Form,
  one: Case,
  declaration: any,
  counts: Counts,
  heard: Array<unknown>,
): unknown => {
  const { setup, record, mapped } = write(counts, heard);
  const loaded = decl(declaration) as any;
  const from = (one.other ? decl(one.declaration()) : loaded) as ReturnType<typeof Decl>;
  const of = (names: Names, use: Use) =>
    (from.of as any)(record(names, one.also, () => Effect.succeed(use)));
  const returned = Effect.map(setup, (use) =>
    of(one.second && use.path === 2 ? one.second : one.table, use),
  );
  switch (form) {
    case "today": {
      const shared = Effect.runSync(write({ ...counts }, heard).setup);
      return Program.implement(
        from.declaration,
        record(one.second ?? one.table, one.also, () => Effect.succeed(shared)) as never,
      );
    }
    case "of":
      return implementOf(loaded, returned as never);
    case "names":
      // The author keeps the list right: it is the table that is wrong. A wrong list is refused as today.
      return implementNames(
        loaded,
        {
          inputs: Object.keys((one.checkedFor?.() ?? declaration).inputs),
          rest: (one.also ?? []) as never,
        } as never,
        returned as never,
      );
    case "table":
      return implementTable(loaded, setup, ((use: Use) => {
        counts.table++;
        return of(one.second && use.path === 2 ? one.second : one.table, use);
      }) as never);
    case "given":
      return implementGiven(
        from.declaration,
        setup,
        mapped(
          one.second ?? one.table,
          one.also,
          (make) =>
            (...args: ReadonlyArray<any>) =>
              make(args.at(-1))(...args.slice(0, -1)),
        ) as never,
      );
    case "each":
      return implementEach(
        from.declaration,
        setup,
        mapped(one.second ?? one.table, one.also, (make) => (use: Use) => make(use)) as never,
      );
    case "yield": {
      const mine = privately(setup);
      return Program.implement(
        from.declaration,
        record(one.second ?? one.table, one.also, () => mine) as never,
      );
    }
  }
};

const say = (made: Result.Result<unknown, any>) =>
  Result.isSuccess(made)
    ? "accepted"
    : `refused ${made.failure.reason} ${made.failure.path.join(".")}`;
const line = ({ setup, handler, service, table }: Counts) =>
  `${setup}/${handler}/${service}` + (table ? ` table ${table}` : "");

export const play = (form: Form, one: Case) =>
  Effect.gen(function* () {
    const counts: Counts = { setup: 0, handler: 0, service: 0, table: 0 };
    const heard: Array<unknown> = [];
    const declaration = one.declaration();
    const implementation = implementAs(form, one, declaration, counts, heard);
    Program.inspect(declaration);
    const bound = Program.bind({ declaration, implementation } as never) as Result.Result<
      unknown,
      any
    >;
    const before = line(counts);
    if (Result.isFailure(bound))
      return { bind: say(bound), before, exits: [], after: before, heard, records: 0, shown: [] };
    const layer = Layer.succeed(Box, {
      contract: box,
      call: () => Effect.sync(() => counts.service++),
    } as never);
    const names = Object.keys(declaration.inputs);
    const lives: Lives = [
      names.map((name) => () => ({ _tag: name, data: { n: 1 } })),
      [() => ({ _tag: names[0], data: { n: 1 } })],
    ];
    const run = yield* runLives(bound.success, [], layer, lives);
    return {
      bind: say(bound),
      before,
      exits: run.exits,
      after: line(counts),
      heard,
      records: run.saved.length,
      shown: run.shown,
    };
  });
