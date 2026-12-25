/** Opens a program on a kernel that is handed in, so that one test can run on the lab's kernel and on a copy. */
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { Effect, Exit, Layer, ManagedRuntime, Option, Schema, Scope, Stream } from "effect";

import type * as Lab from "../../../../candidates/joined/kalfa/index.ts";
import * as Disk from "../../../../candidates/joined/test/disk.ts";
import { folder, until } from "../../../../candidates/joined/test/support.ts";

export { folder, until };
export type Kernel = typeof Lab;

export const start = async (
  kernel: Kernel,
  dir: string,
  program: any,
  layer: any,
  options: { readonly id?: string; readonly args?: unknown } = {},
) => {
  const disk = Disk.open(join(dir, "ledger.db"), {});
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer) as Layer.Layer<any>);
  const scope = Effect.runSync(Scope.make());
  const run = (effect: any): Promise<any> => runtime.runPromise(effect);
  const p: any = await run(
    Scope.provide(
      kernel.Process.make(program, {
        id: "p",
        ...options,
        settings: { recheck: "20 millis" },
      } as never) as any,
      scope,
    ),
  );
  return {
    p,
    run,
    scope,
    send: (input: string, payload: unknown, id: string) => run(p.send(input, payload, { id })),
    /** The failure of a send, as its caller gets it. */
    failure: (input: string, payload: unknown, id: string) =>
      run(Effect.flip(p.send(input, payload, { id }))),
    heard: async (count: number): Promise<ReadonlyArray<any>> =>
      Array.from(await run(Stream.runCollect(Stream.take(p.events, count)))),
    kill: async () => {
      disk.kill();
      await Effect.runPromise(
        Scope.close(scope, Exit.void).pipe(Effect.timeout("500 millis"), Effect.ignore),
      );
    },
  };
};

type Kind = readonly [name: string, schema: Schema.Codec<any, any>, value: unknown];
/** The eight kinds of `../said/forms.test.ts`, in its order and with its values. */
export const eight: ReadonlyArray<Kind> = [
  ["plain fields", Schema.Struct({ n: Schema.Number }), { n: 1 }],
  ["a date", Schema.Struct({ on: Schema.Date }), { on: new Date(0) }],
  ["an option", Schema.Struct({ who: Schema.Option(Schema.String) }), { who: Option.some("a") }],
  ["a bigint", Schema.Struct({ n: Schema.BigInt }), { n: 5n }],
  ["not a number", Schema.Struct({ n: Schema.Number }), { n: Number.NaN }],
  ["plain text", Schema.String, "abc"],
  ["a list", Schema.Array(Schema.Number), [1, 2]],
  ["its own _tag", Schema.TaggedStruct("inner", { n: Schema.Number }), { _tag: "inner", n: 1 }],
];
/** Four more, each in one plain field, so the event's form is not what is asked. */
export const more: ReadonlyArray<Kind> = [
  ["minus zero", Schema.Struct({ n: Schema.Number }), { n: -0 }],
  ["bytes", Schema.Struct({ b: Schema.Uint8Array }), { b: new Uint8Array([1, 2]) }],
  ["undefined in a field", Schema.Struct({ a: Schema.optional(Schema.String) }), { a: undefined }],
  [
    "the text 5 where a bigint may be too",
    Schema.Struct({ v: Schema.Union([Schema.String, Schema.BigInt]) }),
    { v: "5" },
  ],
];

export const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b);
const text = (value: unknown): string => {
  if (value instanceof Error || (value as any)?._tag === "Unreadable")
    return `${(value as any)._tag ?? value}`;
  try {
    return (
      JSON.stringify(value, (_, v) =>
        typeof v === "bigint" ? `${v}n` : Object.is(v, -0) ? "-0" : v,
      ) ?? "undefined"
    );
  } catch {
    return String(value);
  }
};
/** `same`, or what came back in its place. */
export const verdict = (wanted: unknown, got: unknown) => (same(wanted, got) ? "same" : text(got));
const attempt = async (wanted: unknown, work: () => Promise<unknown>) => {
  try {
    return verdict(wanted, await work());
  } catch (error) {
    return `ERROR ${String((error as any)?.cause ?? error)
      .replace(/\s+/g, " ")
      .slice(0, 160)}`;
  }
};

/** Sends one value through every way in and out, and says what came back: at once, and from a new copy after a kill. */
export const ways = async (kernel: Kernel, schema: Schema.Codec<any, any>, value: unknown) => {
  const { Command, Program, State } = kernel;
  const out: Record<string, string> = {};
  /** One program for one way, so that a way that breaks does not hide the others. */
  const way = async (
    name: string,
    declare: object,
    build: (program: any) => any,
    first: (copy: Awaited<ReturnType<typeof start>>) => Promise<unknown>,
    again: (copy: Awaited<ReturnType<typeof start>>) => Promise<unknown>,
    args?: { args: unknown },
  ) => {
    const dir = folder();
    let copy: Awaited<ReturnType<typeof start>> | undefined;
    const opened = async () => {
      const program = Program.make("x", declare as never) as any;
      copy = await start(kernel, dir, program, program.toLayer(build(program)), args);
      return copy;
    };
    const now = await attempt(value, async () => first(await opened()));
    await copy?.kill();
    copy = undefined;
    const later = await attempt(value, async () => again(await opened()));
    await (copy as any)?.kill();
    out[name] = now === later ? now : `${now} / later: ${later}`;
  };

  let seen: Array<unknown> = [];
  await way(
    "an event, from `events`",
    { inputs: { go: {} }, events: { told: schema } },
    (program) => ({ go: () => program.emit("told", value) }),
    async (copy) => {
      await copy.send("go", {}, "1");
      return unnamed(await copy.heard(1));
    },
    async (copy) => unnamed(await copy.heard(1)),
  );
  // The handler of a message runs once, so the later look is at a second message, taken in by the new copy.
  const taken = (id: string) => async (copy: Awaited<ReturnType<typeof start>>) => {
    seen = [];
    await copy.send("go", value, id);
    if (id === "2") await copy.send("go", value, "1"); // the first id again: the same content, so no defect
    return seen.length === 1 ? seen[0] : seen;
  };
  await way(
    "an input's payload",
    { inputs: { go: schema } },
    () => ({ go: (payload: unknown) => Effect.sync(() => void seen.push(payload)) }),
    taken("1"),
    taken("2"),
  );
  await way(
    "an input's reply",
    { inputs: { go: {} }, replies: { go: schema } },
    () => ({ go: () => Effect.succeed(value) }),
    (copy) => copy.send("go", {}, "1"),
    (copy) => copy.send("go", {}, "1"),
  );
  await way(
    "a declared failure",
    { inputs: { go: {} }, error: schema },
    () => ({ go: () => Effect.fail(value) }),
    (copy) => copy.failure("go", {}, "1"),
    (copy) => copy.failure("go", {}, "1"),
  );
  await way(
    "a view's answer",
    { inputs: {}, views: { all: schema } },
    (program) =>
      Effect.as(
        program.view(
          "all",
          Effect.sync(() => value),
        ),
        {},
      ),
    (copy) => copy.run(copy.p.view("all")),
    (copy) => copy.run(copy.p.view("all")),
  );
  await way(
    "a view's argument",
    { inputs: {}, views: { all: Schema.Any } },
    (program) =>
      Effect.as(
        program.view("all", (argument: unknown) => Effect.succeed(argument)),
        {},
      ),
    (copy) => copy.run(copy.p.view("all", value)),
    (copy) => copy.run(copy.p.view("all", value)),
  );
  await way(
    "a saved state",
    { inputs: { go: {} }, views: { all: Schema.Any } },
    (program) =>
      Effect.gen(function* () {
        const state = yield* State.make("s", {
          schema: Schema.Array(schema),
          defaultValue: () => [],
        });
        yield* program.view(
          "all",
          Effect.map(State.get(state), (all: any) => all[0]),
        );
        return { go: () => State.set(state, [value]) };
      }),
    async (copy) => {
      await copy.send("go", {}, "1");
      return copy.run(copy.p.view("all"));
    },
    (copy) => copy.run(copy.p.view("all")),
  );
  await way(
    "the arguments",
    { inputs: {}, args: schema, views: { all: Schema.Any } },
    (program) => Effect.as(program.view("all", program.args), {}),
    (copy) => copy.run(copy.p.view("all")),
    (copy) => copy.run(copy.p.view("all")),
    { args: value },
  );
  // Outside work: the first copy is killed while the work runs, so the second one does it from what is saved.
  const outside = (which: "payload" | "answer" | "failure") => {
    let asked: Array<unknown> = [];
    let answers: Array<unknown> = [];
    let hold = true;
    return way(
      `outside work: its ${which}`,
      { inputs: { go: {} } },
      () =>
        Effect.gen(function* () {
          const work = yield* Command.make("work", {
            payload: which === "payload" ? ((schema as any).fields ?? schema) : {},
            success: which === "answer" ? schema : Schema.Void,
            error: which === "failure" ? schema : Schema.Never,
            run: (payload: unknown) =>
              Effect.suspend((): any => {
                asked.push(payload);
                if (hold) return Effect.never;
                return which === "answer"
                  ? Effect.succeed(value)
                  : which === "failure"
                    ? Effect.fail(value)
                    : Effect.void;
              }),
            onSuccess: (got: unknown, payload: unknown) =>
              Effect.sync(() => void answers.push(which === "payload" ? payload : got)),
            onFailure: (got: unknown) => Effect.sync(() => void answers.push(got)),
          } as any);
          return { go: () => Command.request(work, (which === "payload" ? value : {}) as never) };
        }),
      async (copy) => {
        await copy.send("go", {}, "1");
        await until(() => asked.length === 1);
        return which === "payload" ? asked[0] : value; // the answer comes after the kill
      },
      async () => {
        hold = false;
        await until(() => answers.length === 1);
        return which === "payload" && !same(asked[1], value) ? asked[1] : answers[0];
      },
    );
  };
  for (const which of ["payload", "answer", "failure"] as const) await outside(which);
  return out;
};

/** What was said, if the name on it is right. Else the whole thing that was heard. */
const unnamed = ([heard]: ReadonlyArray<any>) => {
  if (heard._tag !== "told") return { heard };
  const { _tag, ...fields } = heard;
  return "event" in heard ? heard.event : fields;
};
