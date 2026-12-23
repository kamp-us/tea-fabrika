// One job whose step asks its provider for an answer no older than an age, for the laws M3 and M4 of ticket 3831.
import type { Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Context, Deferred, Duration, Effect, Logger, Result, Schema } from "effect";

import { blank, served, type Way, type world } from "./Bindings.test-support.ts";
import { maxAge } from "./Defaults.test-support.ts";
import { native } from "./Pack.test-support.ts";
import { deadlines, each, type Scene, scene } from "./ProviderCalls.test-support.ts";
import { still } from "./Still.test-support.ts";

type Draw = Parameters<typeof world>[0];
type Options = NonNullable<Parameters<typeof scene>[2]>;
type Scripts = NonNullable<Options["scripts"]>;

/** A program that serves the watch and says how often it checks at most, or one that says nothing about it. */
const serving = (name: string, says: boolean) =>
  Program.make(name, {
    ...blank,
    args: { shortest: Schema.optionalKey(Schema.Duration) },
    inputs: { probe: Schema.String.annotate({ actions: [] }) },
    provides: [{ ...served[0]!, ...(says && { minimum: { argument: "shortest" } }) }],
  });
const steps = { keeper: serving("keeper", true), mute: serving("mute", false) };
const implemented = (declaration: typeof steps.keeper) => ({
  declaration,
  implementation: Program.implement(declaration, {
    inputs: { probe: (text) => (text === "quit" ? Process.finish : Effect.void) },
  }),
});
const settings = Program.make("config", { ...blank, provides: [maxAge] });
export const config = Result.getOrThrow(
  Program.bind(
    { declaration: settings, implementation: Program.implement(settings, { inputs: {} }) },
    { name: "/etc/config" },
  ),
);
export const keeper = Result.getOrThrow(Program.bind(implemented(steps.keeper)));
export const mute = Result.getOrThrow(Program.bind(implemented(steps.mute)));

export const seconds = Duration.seconds;
const written = (n: number) => (n % 60 === 0 ? n / 60 + "min" : n + "sec");
/** What the log says of a step that asks for this age, by how often its process checks, or by a process that does not say. */
export const tooSlow = (age: number, shortest?: number) =>
  `Step p needs watch_reviews from @changes checked every ${written(age)}, but @changes ` +
  (shortest === undefined
    ? "does not say how often it can check."
    : `checks no more often than every ${written(shortest)}. Give ${written(shortest)} or longer.`);

/** Who serves the leaf: the process its job started with, the one that took its name, a step of its script, or a step of the calling script. */
export const servers = ["saved", "replaced", "sibling", "caller's"] as const;
export type Server = (typeof servers)[number];
/** The scripts of a job whose leaf is called as `push` says, and whose process is one of its steps when `step` starts one. */
export const scriptsOf = (server: Server, push: string, step = ""): Scripts => ({
  root: "top",
  files:
    server === "sibling"
      ? {
          top: `from . use push, keeper, mute\ninputs go p.go\n       quit near.probe\n${step} as near\n${push} with { changes: @near } as p`,
        }
      : server === "caller's"
        ? {
            top: `from . use inner, keeper, mute\ninputs go i.go\n       quit near.probe\n${step} as near\ninner with { changes: @near } as i`,
            inner: `from . use push\ninputs go p.go\n${push} as p`,
          }
        : { top: `from . use push\ninputs go p.go\n${push} as p` },
});

/** Run every case in a world of its own. `told` has every line its host logged about how often a process checks. */
export const tried = <A, R>(
  cases: readonly A[],
  run: (one: A, told: string[]) => Effect.Effect<void, unknown, R>,
) =>
  each(cases, (one) => {
    const told: string[] = [];
    const logger = Logger.map(Logger.formatStructured, ({ message }) => {
      const text = Array.isArray(message) ? message.join(" ") : String(message);
      if (text.includes("@changes")) told.push(text);
    });
    return run(one, told).pipe(Effect.provide(Logger.layer([logger])));
  });

/** One job whose leaf asks for an age, and how often the leaf's body ran. */
export const bed = Effect.fnUntraced(function* (
  draw: Draw,
  told: readonly string[],
  way: Way,
  { server = "replaced", ...options }: Options & { readonly server?: Server } = {},
) {
  let work = 0;
  const own = server === "sibling" || server === "caller's";
  const s: Scene = yield* scene(draw, own ? "own" : way, {
    ...(!own && { service: keeper, given: { shortest: seconds(1) } }),
    inside: server === "caller's",
    natives: Object.entries(steps).map(([name, declaration]) =>
      native(name, implemented(declaration)),
    ),
    extra: {
      programs: [config, keeper, mute],
      declared: [
        ["/etc/config", settings],
        ["keeper", steps.keeper],
        ["mute", steps.mute],
      ],
      services: Context.empty(),
    },
    ...options,
    asks: {
      way,
      age: { _tag: "argument", name: "every" },
      around: (one) => {
        work++;
        return one;
      },
      ...options.asks,
    },
  });
  let changed: Effect.Effect<void> = Effect.void;
  /** Do this once, just before the leaf asks next. The `ask` that brings it there waits until it is done, so the clock stands still for it. */
  const before = (run: Parameters<typeof s.before>[0]) => {
    const done = Deferred.makeUnsafe<void>();
    changed = Deferred.await(done);
    s.before((n) => Effect.ensuring(run(n), Deferred.succeed(done, undefined)));
  };
  const ask = Effect.fnUntraced(function* (...given: Parameters<typeof s.ask>) {
    // A runner looks once by itself after its first turn. That look must not fall in a change.
    yield* still;
    yield* s.ask(...given);
    yield* changed;
  });
  /** Another process takes the provider's name, and checks this often at most. */
  const swap = (shortest: number, program = keeper) =>
    Effect.andThen(s.leave, s.come(program, { shortest: seconds(shortest) }));
  /** What a person or the ledger can see of the leaf's calls by now. */
  const seen = Effect.gen(function* () {
    const starts = (yield* s.f.rows(s.leaf())).filter((row) => row.type === "starting");
    return {
      calls: s.f.calls.map((call) => call.id),
      limits: yield* deadlines(s.f),
      reasons: yield* s.reasons,
      told: told.slice(),
      starts: starts.length,
    };
  });
  return { ...s, before, ask, swap, seen, work: () => work };
});

/** A read of the ledger in which the step's age, or its process's interval, was saved as this. */
export const resaved =
  (fields: () => Readonly<Record<string, unknown>>) =>
  (tx: Transaction): Transaction => ({
    ...tx,
    read: (stream, ...rest) => {
      const page = tx.read(stream, ...rest);
      if (!stream.startsWith("processes/")) return page;
      let text = JSON.stringify(page.entries);
      for (const [name, value] of Object.entries(fields()))
        text = text.replaceAll(
          new RegExp(`"${name}":\\{[^}]*\\}`, "gu"),
          `"${name}":${JSON.stringify(value)}`,
        );
      return { ...page, entries: JSON.parse(text) };
    },
  });

/** What the leaf asks for in most laws, in seconds, and its script. */
export const AGE = 30;
export const plain = scriptsOf("replaced", `push --every ${AGE}sec`);
