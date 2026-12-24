// Throwaway. A caller of `Program.bind` who writes the generated shape by hand, with no build and no loader. `node direct.ts` in a patched checkout.
// Each value in the entry is watched, so the run itself says what `bind` looked at.
import { Journal, Program } from "@kalfa/program";
import { Cause, Effect, Exit, Result, Schema, Stream } from "effect";

const calls: Array<string> = [];
const touched: Array<string> = [];
/** Notes each look at a value: a read of a member, a question whether it has one, a call. */
const watched = <T extends object>(name: string, value: T): T =>
  new Proxy(value, {
    get: (on, key) => (touched.push(name), Reflect.get(on, key)),
    has: (on, key) => (touched.push(name), Reflect.has(on, key)),
    apply: (on: any, self, given) => (
      touched.push(name + " called"),
      Reflect.apply(on, self, given)
    ),
  });
const text = Schema.Struct({ text: Schema.String }).annotate({ actions: ["demo"] } as any);
const declaration: any = Program.make("demo", {
  args: {},
  inputs: { first: text, second: text },
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
} as any);
const handler = (name: string) => () => Effect.sync(() => void calls.push("handler " + name));
const setup = (table: object) =>
  Effect.gen(function* () {
    yield* Effect.sync(() => calls.push("setup"));
    return declaration.of(table);
  });
/** What the generator writes for one name. It is a function, whatever setup does. */
const row = (name: string) => watched("row " + name, (data: any, made: any) => made[name](data));
const rows = { first: row("first"), second: row("second") };
const whole = { first: handler("first"), second: handler("second") };

const say = async (what: string, given: unknown) => {
  calls.length = 0;
  const implementation = (Program.implement as any)(declaration, given);
  touched.length = 0;
  const bound: any = (Program.bind as any)({ declaration, implementation }, { name: "/demo" });
  const looked = `calls at bind ${calls.length}, looks at setup or into a row at bind ${touched.length}`;
  touched.length = 0;
  if (Result.isFailure(bound)) {
    const { reason, path } = bound.failure as any;
    return console.log(`${what}\n    refused (${reason} ${path.join(".")}), ${looked}`);
  }
  const messages = Stream.make(
    { _tag: "first", data: { text: "t" } },
    { _tag: "second", data: { text: "t" } },
  );
  const end: any = await Effect.runPromiseExit(
    messages.pipe(
      (bound.success as any)(),
      Stream.runDrain,
      Effect.provide(Journal.layerMemory),
    ) as any,
  );
  const died: any = Exit.isFailure(end) ? Cause.squash(end.cause) : undefined;
  console.log(
    `${what}\n    ACCEPTED, ${looked}, then: ${calls.join(", ")}${died ? ` | ended: ${died.reason} ${died.path?.join(".")}` : ""}${touched.length ? ` (looks after the start: ${touched.length})` : ""}`,
  );
};
await say("today's form, whole", { inputs: whole });
await say("today's form, `second` missing", { inputs: { first: whole.first } });
await say("the setup alone, with no visible table", setup(whole));
await say("generated shape, whole", { inputs: rows, setup: watched("setup", setup(whole)) });
await say("generated shape, `second` missing in the visible table", {
  inputs: { first: rows.first },
  setup: watched("setup", setup(whole)),
});
await say("a lie: `second` in the visible table, missing in setup", {
  inputs: rows,
  setup: watched("setup", setup({ first: whole.first })),
});
await say("a lie: `second` in the visible table, 5 in setup", {
  inputs: rows,
  setup: watched("setup", setup({ ...whole, second: 5 })),
});
await say("a lie: setup has a `third` that the visible table does not show", {
  inputs: rows,
  setup: watched("setup", setup({ ...whole, third: handler("third") })),
});
