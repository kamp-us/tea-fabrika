// What the laws of the span store (store.test.ts) share: a store that records what it was given and what it saw at its
// closing step, the repos that name one (or two, or a broken one) built on top of a repo from run.test-support.ts, and
// the runner of a run that is stopped from outside. Each law applies every class to each seed it draws, so each class it
// must reach is in every run, and no run can pass on less. Nothing here knows what `kalfa` does with a store: each case
// carries what must come out, worked out from the seed and from the same repo run without a store.
import {
  Console,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
  Tracer,
} from "effect";
import { Command } from "effect/cli";
import { TestClock, TestConsole } from "effect/testing";

import { main } from "./internal/run.ts";
import { buildWorld, endings, refusals } from "./run.cases.test-support.ts";
import {
  at,
  Entry,
  LISTS,
  modelFailure,
  packageName,
  platform,
  recording,
  standIn,
  Step,
  textVariants,
  toSpecifier,
  type Ran,
  type Repo,
  type Seed,
  type SpanRecord,
} from "./run.test-support.ts";
import * as Subcommand from "./Subcommand.ts";

/** The subpath a store's `kalfa.spans` field names, unless a class names another. */
const SPANS = "./spans";

// ---- a store that records

/** How a store's Layer builds. */
type Build = "ok" | "fails" | "dies" | "needs-service" | "never";

/** How a store's closing step ends. A finalizer cannot fail in a typed way, so it dies, dies with a text, or interrupts itself. */
type Close = "ok" | "dies" | "dies-with-text" | "interrupts" | "hangs";

/** A call a store's tracer or one of its spans may throw from. */
export type Method = "span" | "end" | "attribute" | "event" | "addLinks" | "spanId" | "traceId";

/** Which call of a store throws, and on the spans of which names: every span, or only those named. */
export interface Throws {
  readonly method: Method;
  readonly on: "every" | ReadonlyArray<string>;
}

/** Whether a store with `throws` throws from `method` on a span named `name`. */
export const throwsOn = (throws: Throws | undefined, method: Method, name: string): boolean =>
  throws !== undefined &&
  throws.method === method &&
  (throws.on === "every" || throws.on.includes(name));

/** A call a span of a store was given. */
type Received = "end" | "attribute" | "event" | "addLinks";

/**
 * A span of a store that throws where `throws` says, before it does anything, counts each call of `end`, and logs every
 * call it is given, even after it has ended. One whose name is in `unsampled` says it is not sampled.
 */
export class StoreSpan extends Tracer.NativeSpan {
  readonly throws: Throws | undefined;
  ends = 0;
  readonly received: Array<Received> = [];

  constructor(
    options: ConstructorParameters<typeof Tracer.NativeSpan>[0],
    throws: Throws | undefined,
    unsampled: ReadonlyArray<string>,
  ) {
    super({ ...options, sampled: unsampled.includes(options.name) ? false : options.sampled });
    this.throws = throws;
  }

  private check(method: Method): void {
    if (method !== "spanId" && method !== "traceId" && method !== "span") {
      this.received.push(method);
    }

    if (throwsOn(this.throws, method, this.name)) {
      throw new Error(`the store's ${method} threw`);
    }
  }

  override get spanId(): string {
    this.check("spanId");

    return super.spanId;
  }

  override get traceId(): string {
    this.check("traceId");

    return super.traceId;
  }

  /** The span's id as it is, for the law that reads it: never throws. */
  ownSpanId(): string {
    return super.spanId;
  }

  /** The span's trace id as it is, for the law that reads it: never throws. */
  ownTraceId(): string {
    return super.traceId;
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    this.ends += 1;
    this.check("end");
    super.end(endTime, exit);
  }

  override attribute(key: string, value: unknown): void {
    this.check("attribute");
    super.attribute(key, value);
  }

  override event(name: string, startTime: bigint, attributes?: Record<string, unknown>): void {
    this.check("event");
    super.event(name, startTime, attributes);
  }

  override addLinks(links: ReadonlyArray<Tracer.SpanLink>): void {
    this.check("addLinks");
    super.addLinks(links);
  }
}

/** A store's tracer that keeps every span it makes, throws where `throws` says, and marks the spans named in `unsampled` not sampled. */
export const storeTracer = (throws?: Throws, unsampled: ReadonlyArray<string> = []) => {
  const made: Array<StoreSpan> = [];

  const tracer = Tracer.make({
    span(options) {
      if (throwsOn(throws, "span", options.name)) {
        throw new Error("the store's span threw");
      }

      const span = new StoreSpan(options, throws, unsampled);

      made.push(span);

      return span;
    },
  });

  const spans = (): ReadonlyArray<SpanRecord> =>
    made.map((span) => ({
      name: span.name,
      spanId: span.ownSpanId(),
      parent: Option.getOrUndefined(
        Option.map(span.parent, (found) =>
          found instanceof StoreSpan ? found.ownSpanId() : found.spanId,
        ),
      ),
      attributes: span.attributes,
      events: span.events.map(([name, , attributes]) => ({ name, attributes })),
      ended: Predicate.isTagged(span.status, "Ended"),
    }));

  return { tracer, made: (): ReadonlyArray<StoreSpan> => made, spans };
};

/** What a store's Layer does. A store that gives more than the tracer gives a `Console` and a `Path` beside it. */
interface StoreSpec {
  readonly build: Build;
  readonly close: Close;
  readonly beside: boolean;
  /** Where its tracer throws; none by default. */
  readonly throws: Throws | undefined;
  /** Runs as the Layer starts to build, before it fails, dies or waits. */
  readonly onBuild: Effect.Effect<void>;
  /** Runs as the closing step starts, before it waits for ever (`hangs`). */
  readonly onClose: Effect.Effect<void>;
}

/** A service that Node's platform does not give: a Layer that needs it dies as it builds. */
class Missing extends Context.Service<Missing, { readonly value: string }>()(
  "@kalfa/cli/store.test/Missing",
) {}

/** What a store saw of a run. Read after the run, since the run is what fills it. */
interface Journal {
  /** Every span its tracer was given, in order. */
  readonly spans: () => ReadonlyArray<SpanRecord>;
  /** How many times its Layer began to build. */
  readonly built: () => number;
  /** The spans it held at each run of its closing step: one entry for each time it ran. */
  readonly closes: () => ReadonlyArray<ReadonlyArray<SpanRecord>>;
  /** What was written through the `Console` it gave, when it gave one. */
  readonly console: () => ReadonlyArray<string>;
}

/** A Layer a store may give: any, since `kalfa` builds it with Node's platform and takes only its tracer. */
type StoreLayer = Layer.Layer<never, unknown, unknown>;

/** What an entry may export under `layer`: a Layer, or one of the values that are none. */
type Exported = StoreLayer | Tracer.Tracer | Effect.Effect<number> | (() => StoreLayer) | null;

/** What a `kalfa.spans` field may hold in a manifest: a path, or one of the values that are none. */
type Field =
  | string
  | number
  | boolean
  | null
  | ReadonlyArray<string>
  | Readonly<Record<string, never>>;

/** A store's Layer, the value its entry exports as `layer`, with the journal of what it was given. */
interface Recorded {
  readonly layer: StoreLayer;
  readonly journal: Journal;
}

/** A store whose Layer gives a tracer that keeps every span, and whose closing step keeps what the tracer held. */
export const makeStore = (spec: Partial<StoreSpec> = {}): Recorded => {
  const {
    build = "ok",
    close = "ok",
    beside = false,
    onBuild = Effect.void,
    onClose = Effect.void,
    throws,
  } = spec;
  const held = storeTracer(throws);
  const closed: Array<ReadonlyArray<SpanRecord>> = [];
  const written: Array<string> = [];
  const starts: Array<true> = [];

  const closing = Effect.suspend(() => {
    closed.push(held.spans());

    switch (close) {
      case "ok":
        return Effect.void;
      case "dies":
        return Effect.die(new Error("the store could not close"));
      case "dies-with-text":
        return Effect.die("the store could not close");
      case "interrupts":
        return Effect.interrupt;
      case "hangs":
        return Effect.andThen(onClose, Effect.never);
    }
  });

  const tracer = Layer.effect(
    Tracer.Tracer,
    Effect.gen(function* () {
      yield* Effect.sync(() => starts.push(true));
      yield* onBuild;

      switch (build) {
        case "ok":
          break;
        case "fails":
          return yield* Effect.fail("the store's client key is missing");
        case "dies":
          return yield* Effect.die(new Error("the store could not build"));
        case "needs-service":
          yield* Missing;
          break;
        case "never":
          return yield* Effect.never;
      }

      yield* Effect.addFinalizer(() => closing);

      return held.tracer;
    }),
  );

  // A console that keeps what it is given, and a path that resolves to a place no repo has: each shows where a handler's line or path went.
  const keeping = Object.assign(Object.create(console), {
    log: (...args: ReadonlyArray<unknown>) => written.push(args.map(String).join(" ")),
    error: (...args: ReadonlyArray<unknown>) => written.push(args.map(String).join(" ")),
  });

  const elsewhere = Layer.effect(
    Path.Path,
    Effect.gen(function* () {
      const path = yield* Path.Path;

      return Path.make({ ...path, resolve: (...segments) => `/store-path/${segments.join("/")}` });
    }),
  );

  return {
    layer: beside
      ? Layer.mergeAll(tracer, Layer.succeed(Console.Console, keeping), elsewhere)
      : tracer,
    journal: {
      spans: held.spans,
      built: () => starts.length,
      closes: () => closed,
      console: () => written,
    },
  };
};

/** The entry of a store package: a module with an own `layer` key. */
export const spansEntry = (layer: Exported): Entry => Entry.Module({ exports: { layer } });

// ---- naming a store in a repo

const Json = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const parsed = (text: string | undefined): Record<string, unknown> =>
  Schema.decodeUnknownSync(Json)(text ?? "{}");

/** The subpath a `kalfa.spans` value names, for the specifier its entry is found under: any value that is no path names `SPANS`. */
const entrySubpath = (field: Field): string => (Predicate.isString(field) ? field : SPANS);

type List = (typeof LISTS)[number];

/** A package that is only a store: its name, the list the root manifest holds it in, its `kalfa.spans` value and its entry. */
interface StorePackage {
  readonly name: string;
  readonly list: List;
  readonly field: Field;
  readonly entry: Entry | undefined;
}

/** The repo, and a package that is only a store, installed and listed as a direct dependency. */
const withStore = (repo: Repo, store: StorePackage): Repo => {
  const root = parsed(repo.root);
  const listed = root[store.list];

  return {
    ...repo,
    root: JSON.stringify({
      ...root,
      [store.list]: { ...(Predicate.isObject(listed) ? listed : {}), [store.name]: "1.0.0" },
    }),
    installed: {
      ...repo.installed,
      [store.name]: JSON.stringify({
        name: store.name,
        version: "1.0.0",
        kalfa: { spans: store.field },
      }),
    },
    entries:
      store.entry === undefined
        ? repo.entries
        : { ...repo.entries, [toSpecifier(store.name, entrySubpath(store.field))]: store.entry },
  };
};

/** The repo, and a package it already has (a subcommand's) that also names a store: both fields in one manifest. */
const withStoreIn = (repo: Repo, name: string, field: Field, entry: Entry | undefined): Repo => {
  if (!Object.hasOwn(repo.installed, name)) {
    throw new Error(`a case puts a store in ${name}, which the repo does not have installed`);
  }

  const manifest = parsed(repo.installed[name]);
  const kalfa = manifest.kalfa;

  return {
    ...repo,
    installed: {
      ...repo.installed,
      [name]: JSON.stringify({
        ...manifest,
        kalfa: { ...(Predicate.isObject(kalfa) ? kalfa : {}), spans: field },
      }),
    },
    entries:
      entry === undefined
        ? repo.entries
        : { ...repo.entries, [toSpecifier(name, entrySubpath(field))]: entry },
  };
};

const withoutSpans = (text: string): string => {
  const manifest = Schema.decodeUnknownOption(Json)(text);

  if (Option.isNone(manifest) || !Predicate.isObject(manifest.value.kalfa)) {
    return text;
  }

  return JSON.stringify({
    ...manifest.value,
    kalfa: Object.fromEntries(
      Object.entries(manifest.value.kalfa).filter(([key]) => key !== "spans"),
    ),
  });
};

/** The same repo with `kalfa.spans` taken off every package: what a run does when no store is named. */
export const withoutStores = (repo: Repo): Repo => ({
  ...repo,
  installed: Object.fromEntries(
    Object.entries(repo.installed).map(([name, text]) => [name, withoutSpans(text)]),
  ),
});

// ---- what a case is

/** A repo the laws put a store in, and what a run of it prints and answers with no store. */
interface Base {
  readonly id: string;
  readonly repo: Repo;
  readonly args: ReadonlyArray<string>;
  readonly ran: Ran;
  readonly expected: {
    readonly code: 0 | 1 | 2;
    readonly out: ReadonlyArray<string>;
    readonly err: ReadonlyArray<string>;
  };
}

/** The ways a run ends that a store is put in front of: clean, reported, a failure, a defect, a bad invocation, help and the version. */
const ENDINGS: ReadonlyArray<string> = [
  "finish/none",
  "finish/mixed",
  "fail/message",
  "die/message",
  "interrupt",
  "parse/unknown-flag",
  "help/root",
  "version",
  "text/mixed",
];

/** The id of the base whose start is refused after the store was built: an entry that exports no subcommand. */
const REFUSED = "refused/no-subcommand";

/** Every id `bases` makes. */
export const BASE_IDS: ReadonlyArray<string> = [...ENDINGS, REFUSED];

/** The runs a store is put in front of, from one seed: each way a run ends, and a start refused after the store was built. */
export const bases = (seed: Seed): Effect.Effect<ReadonlyArray<Base>> =>
  Effect.gen(function* () {
    const done = yield* endings(seed);
    const refused = (yield* refusals(seed)).find((one) => one.id === "no-subcommand/no-key");

    const chosen = ENDINGS.flatMap((id): ReadonlyArray<Base> => {
      const found = done.find((one) => one.id === id);

      return found === undefined
        ? []
        : [
            {
              id,
              repo: found.repo,
              args: found.args,
              ran: found.ran,
              expected: { code: found.code, out: found.out, err: found.err },
            },
          ];
    });

    return refused === undefined
      ? chosen
      : [
          ...chosen,
          {
            id: REFUSED,
            repo: refused.repo,
            args: refused.args,
            ran: refused.ran,
            expected: { code: 2, out: [], err: [modelFailure(refused.message ?? "")] },
          },
        ];
  });

/** Kind a store is put: in a package of its own, or in the package that gives the subcommand. */
export type Kind = "own" | "shared";

/** The repo with a store named in it. A store of its own sits in a list the seed picks, so each list is met. */
export const storeIn = (kind: Kind, seed: Seed, repo: Repo, entry: Entry): Repo =>
  kind === "own"
    ? withStore(repo, {
        name: packageName(seed, 8),
        list: at(LISTS, seed.nums[0] ?? 0),
        field: SPANS,
        entry,
      })
    : withStoreIn(repo, packageName(seed, 0), SPANS, entry);

/** The names of the spans a run made, sorted. */
export const names = (spans: ReadonlyArray<SpanRecord>): ReadonlyArray<string> =>
  spans.map((span) => span.name).toSorted();

// ---- the classes of a store that stops the start

const MISSING_DEFAULT = (name: string, subpath: string) =>
  `${name} names ${subpath} in its kalfa.spans field, but its exports give that path no "default" condition, so kalfa cannot load it.`;

const BAD_FIELD = (name: string) =>
  `${name}'s kalfa.spans field must be "." or a "./" path inside the package.`;

const TWO = (names: ReadonlyArray<string>) =>
  `More than one package names a store in its kalfa.spans field: ${names.toSorted().join(", ")}. Keep one.`;

/** One run that must stop the start: its repo, the one line it must print, and the specifiers of the stores that must not be loaded. */
interface Refusing {
  readonly id: string;
  readonly repo: Repo;
  readonly args: ReadonlyArray<string>;
  readonly ran: Ran;
  /** The message before it is escaped. */
  readonly message: string;
  /** The specifier of every store entry the run must leave alone. */
  readonly untouched: ReadonlyArray<string>;
}

/** Values for a `kalfa.spans` field that is no path inside the package, and every one a different way. */
const badFields = (seed: Seed): ReadonlyArray<Field> => {
  const first = at(seed.words, 0);
  const second = at(seed.words, 1);

  return [
    at(seed.nums, 0),
    null,
    true,
    {},
    [SPANS],
    "",
    `${first}/${second}`,
    `/${first}`,
    `../${first}`,
    `./${first}/../${second}`,
    `./${first}/./${second}`,
    `./${first}//${second}`,
    "./",
    `.${first}`,
  ];
};

/** The subpaths a store's entry may be named by: the usual one, the package itself, one with parts, and two of words of the seed. */
const subpaths = (seed: Seed): ReadonlyArray<string> => [
  SPANS,
  ".",
  "./a/b",
  `./${at(seed.words, 4)}`,
  `./${at(seed.words, 5)}/${at(seed.words, 6)}`,
];

/** Every class that stops the start for a store: two or three stores, an entry with no `default` condition, and a field that is no path. */
export const refusingStores = (seed: Seed): Effect.Effect<ReadonlyArray<Refusing>> =>
  Effect.gen(function* () {
    const world = yield* buildWorld(seed, [Step.Log({ text: "must not run" })]);
    const carrier = packageName(seed, 0);
    const stores = [8, 9, 10].map((index) => ({
      name: packageName(seed, index),
      list: at(LISTS, index),
    }));
    const a = at(stores, 0);
    const b = at(stores, 1);
    const c = at(stores, 2);

    const entry = () => spansEntry(makeStore().layer);

    const store = (one: { readonly name: string; readonly list: List }): StorePackage => ({
      ...one,
      field: SPANS,
      entry: entry(),
    });

    const found: Array<Refusing> = [];

    const add = (id: string, repo: Repo, message: string, untouched: ReadonlyArray<string>) =>
      found.push({
        id,
        repo,
        args: [at(world.specs, 0).root, "act"],
        ran: world.ran,
        message,
        untouched,
      });

    const own = (...stores: ReadonlyArray<{ readonly name: string; readonly list: List }>) =>
      stores.reduce((repo, one) => withStore(repo, store(one)), world.repo);

    const specifier = (name: string) => toSpecifier(name, SPANS);

    add("two-stores/own", own(a, b), TWO([a.name, b.name]), [specifier(a.name), specifier(b.name)]);
    add("two-stores/three", own(a, b, c), TWO([a.name, b.name, c.name]), [
      specifier(a.name),
      specifier(b.name),
      specifier(c.name),
    ]);

    // A package that gives a subcommand and a store, and a package that is only a store.
    add("two-stores/shared", withStoreIn(own(a), carrier, SPANS, entry()), TWO([carrier, a.name]), [
      specifier(a.name),
      specifier(carrier),
    ]);

    for (const subpath of subpaths(seed)) {
      add(
        "no-default/own",
        withStore(world.repo, { ...a, field: subpath, entry: Entry.NoDefault() }),
        MISSING_DEFAULT(a.name, subpath),
        [],
      );

      add(
        "no-default/shared",
        withStoreIn(world.repo, carrier, subpath, Entry.NoDefault()),
        MISSING_DEFAULT(carrier, subpath),
        [],
      );
    }

    for (const field of badFields(seed)) {
      add(
        "bad-field/own",
        withStore(world.repo, { ...a, field, entry: entry() }),
        BAD_FIELD(a.name),
        [specifier(a.name)],
      );

      add(
        "bad-field/shared",
        withStoreIn(world.repo, carrier, field, entry()),
        BAD_FIELD(carrier),
        [specifier(carrier)],
      );
    }

    return found;
  });

/** The class ids `refusingStores` makes. */
export const REFUSING_IDS: ReadonlyArray<string> = [
  "two-stores/own",
  "two-stores/three",
  "two-stores/shared",
  "no-default/own",
  "no-default/shared",
  "bad-field/own",
  "bad-field/shared",
];

// ---- the classes of a store that is broken, and a run goes on

/** The short fixed reason the line about a store that did not load ends with: never the text of what was thrown. */
type Reason = "its module threw" | "it exports no layer" | "its layer is not a Layer";

/** What the line about a store that did not load says, before it is escaped. */
const NOT_LOADED = (name: string, reason: Reason): string =>
  `The store in ${name} did not load, so this run's spans are dropped (${reason}).`;

/** One broken store in a repo: the repo with it, the same repo without any `kalfa.spans`, and what must follow. */
interface Broken {
  readonly id: string;
  readonly repo: Repo;
  readonly baseline: Repo;
  readonly args: ReadonlyArray<string>;
  /** The message of the one warning line, before it is escaped; none when the run goes on without a word. */
  readonly warning: string | undefined;
  /** The store that was built, when the class has a Layer that is a Layer. */
  readonly journal: Journal | undefined;
  /** How many times its Layer must have begun to build, and how many times its closing step must have run. */
  readonly built: 0 | 1;
  readonly closed: 0 | 1;
}

/** Values that are not a Layer, one of each kind a package might export under `layer` by mistake. */
const notLayers = (): ReadonlyArray<readonly [string, Exported]> => [
  ["g/tracer", Tracer.make({ span: (options) => new Tracer.NativeSpan(options) })],
  ["g/effect", Effect.succeed(1)],
  ["g/function", () => Layer.empty],
  ["g/null", null],
];

/** The spans (k) and (m) throw on one at a time. */
const THROWING_SPANS: ReadonlyArray<string> = ["cli.find", "cli.run", "cli.exit"];

/** The spans `kalfa` annotates, which (r) throws on one at a time. */
const ANNOTATED_SPANS: ReadonlyArray<string> = ["cli.run", "cli.exit", "cli.load"];

/** Every class of a store that is broken, each in the repo of a base, so a run goes on as it would with no store. */
export const brokenStores = (seed: Seed, base: Base): ReadonlyArray<Broken> => {
  const name = packageName(seed, 8);
  const baseline = withoutStores(base.repo);

  const put = (
    id: string,
    reason: Reason,
    entry: Entry,
    options: { readonly name?: string; readonly shared?: boolean } = {},
  ) => {
    const named = options.name ?? name;

    return {
      id,
      repo:
        options.shared === true
          ? withStoreIn(base.repo, packageName(seed, 0), SPANS, entry)
          : withStore(base.repo, { name: named, list: at(LISTS, 8), field: SPANS, entry }),
      baseline,
      args: base.args,
      warning: NOT_LOADED(options.shared === true ? packageName(seed, 0) : named, reason),
      journal: undefined,
      built: 0,
      closed: 0,
    } satisfies Broken;
  };

  const silent = (id: string, spec: Partial<StoreSpec>, closed: 0 | 1): Broken => {
    const recorded = makeStore(spec);

    return {
      ...put(id, "its module threw", spansEntry(recorded.layer)),
      warning: undefined,
      journal: recorded.journal,
      built: 1,
      closed,
    };
  };

  // (f) A layer that is only on the prototype, which dies as it builds: a read through the prototype would see it.
  const inherited = makeStore({ build: "dies" });

  const loud: ReadonlyArray<Broken> = [
    put("e/throws", "its module threw", Entry.Throws()),
    put("e/throws-shared", "its module threw", Entry.Throws(), { shared: true }),
    put("f/none", "it exports no layer", Entry.Module({ exports: { other: 1 } })),
    {
      ...put(
        "f/inherited",
        "it exports no layer",
        Entry.Module({ exports: Object.create({ layer: inherited.layer }) }),
      ),
      journal: inherited.journal,
    },
    ...notLayers().map(([id, value]) => put(id, "its layer is not a Layer", spansEntry(value))),
    // (t) A package name with a line break, an escape character and a right-to-left override, in a store whose import throws.
    ...textVariants(at(seed.texts, 2)).map(({ id, text }) =>
      put(`t/${id}`, "its module threw", Entry.Throws(), { name: text }),
    ),
  ];

  // (k) a tracer whose `span()` throws, (m) a span whose `end()` throws, (r) a span whose `attribute()` throws: for every
  // span, or for one. `cli.find` is left out of (r), since no code annotates it.
  const throwing = (
    letter: string,
    method: Method,
    only: ReadonlyArray<string>,
  ): ReadonlyArray<Broken> => [
    silent(`${letter}/every`, { throws: { method, on: "every" } }, 1),
    ...only.map((span) =>
      silent(`${letter}/${span.slice("cli.".length)}`, { throws: { method, on: [span] } }, 1),
    ),
  ];

  return [
    ...loud,
    ...throwing("k", "span", THROWING_SPANS),
    ...throwing("m", "end", THROWING_SPANS),
    ...throwing("r", "attribute", ANNOTATED_SPANS),
    silent("h/typed", { build: "fails" }, 0),
    silent("i/dies", { build: "dies" }, 0),
    silent("i/needs-service", { build: "needs-service" }, 0),
    silent("j/dies", { close: "dies" }, 1),
    silent("j/dies-with-text", { close: "dies-with-text" }, 1),
    silent("j/interrupts", { close: "interrupts" }, 1),
  ];
};

/** The class ids `brokenStores` makes for each base. */
export const BROKEN_IDS: ReadonlyArray<string> = [
  "e/throws",
  "e/throws-shared",
  "f/none",
  "f/inherited",
  "g/tracer",
  "g/effect",
  "g/function",
  "g/null",
  "t/plain",
  "t/control",
  "t/format",
  "t/surrogate",
  "t/separator",
  "t/backslash",
  "t/wide",
  "t/crlf",
  "t/mixed",
  "k/every",
  "k/find",
  "k/run",
  "k/exit",
  "m/every",
  "m/find",
  "m/run",
  "m/exit",
  "r/every",
  "r/run",
  "r/exit",
  "r/load",
  "h/typed",
  "i/dies",
  "i/needs-service",
  "j/dies",
  "j/dies-with-text",
  "j/interrupts",
];

// ---- a run that is stopped from outside

/** A subcommand `<root> act` whose handler says it has started and then waits for ever. */
export const holding = (root: string, started: Deferred.Deferred<void>) =>
  Subcommand.make(
    Command.make(root).pipe(
      Command.withSubcommands([
        Command.make("act", {}, () =>
          Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
        ),
      ]),
    ),
    { layer: Layer.empty, diagnostics: [] },
  );

/** What a stopped run did: whether it got as far as the place it was to be stopped at, and what it wrote to standard error. */
interface Stopped {
  readonly reached: boolean;
  /** Whether the run ended within half a second of being interrupted. */
  readonly ended: boolean;
  readonly err: ReadonlyArray<string>;
}

/**
 * Runs `main` on a repo in a fiber of its own, waits until `started` says it is where it is to be stopped (or until the
 * run ends, which means it never got there), then interrupts it from outside, as Ctrl-C does.
 */
export const runStopped = (
  repo: Repo,
  args: ReadonlyArray<string>,
  started: Deferred.Deferred<void>,
) =>
  Effect.gen(function* () {
    const world = standIn(repo);
    const before = (yield* TestConsole.errorLines).length;

    const fiber = yield* main(args).pipe(
      Effect.provide(Layer.mergeAll(world.layer, platform)),
      Effect.withTracer(recording().tracer),
      // Detached, so a run that cannot be interrupted is a failed law, and not a test that waits for it for ever.
      Effect.forkDetach,
    );

    const place = yield* Effect.raceFirst(
      Effect.as(Deferred.await(started), "there" as const),
      Effect.as(Fiber.await(fiber), "over" as const),
    );

    // A run that does not end once it is interrupted is a failure, found by the real clock, since the test clock never moves on its own. The interrupt is sent from a fiber of its own, since it waits for the run to end.
    if (place === "there") {
      yield* Effect.forkDetach(Fiber.interrupt(fiber));
    }

    const ended =
      place === "there"
        ? yield* Effect.raceFirst(
            Effect.as(Fiber.await(fiber), true),
            Effect.as(TestClock.withLive(Effect.sleep("500 millis")), false),
          )
        : false;

    return {
      reached: place === "there",
      ended,
      err: (yield* TestConsole.errorLines).slice(before).map(String),
    } satisfies Stopped;
  });

// ---- a program the guard is driven by (K31)

/** One span of the program: its name, the index of its parent (none for the root) and of its children, in order. */
interface Node {
  readonly index: number;
  readonly name: string;
  readonly parent: number | undefined;
  readonly children: ReadonlyArray<number>;
}

/** The tree of spans a program opens, a span inside the tree with a parent and a child, and the span the program ends by hand. */
interface Tree {
  readonly nodes: ReadonlyArray<Node>;
  readonly inner: number;
  readonly hand: number;
}

const TREE_SIZE = 6;

/** A tree from one seed. The first three spans are a chain, so a span with both a parent and a child is always there; the rest hang where the seed says. */
export const tree = (seed: Seed): Tree => {
  const parents = Array.from({ length: TREE_SIZE }, (_, index) =>
    index === 0 ? undefined : index <= 2 ? index - 1 : at(seed.nums, index) % index,
  );

  const nodes = parents.map((parent, index) => ({
    index,
    name: `n${index}-${at(seed.words, index)}`,
    parent,
    children: parents.flatMap((other, child) => (other === index ? [child] : [])),
  }));

  const inner = nodes.filter((node) => node.parent !== undefined && node.children.length > 0);

  return { nodes, inner: at(inner, at(seed.nums, 0)).index, hand: at(seed.nums, 1) % TREE_SIZE };
};

/** The order the program opens the spans of a tree in: each span before its children, the children in order. */
export const opening = (shape: Tree): ReadonlyArray<number> => {
  const visit = (index: number): ReadonlyArray<number> => [
    index,
    ...at(shape.nodes, index).children.flatMap((child) => visit(child)),
  ];

  return visit(0);
};

/**
 * A program that opens the spans of a tree with `Effect.withSpan`, each with an attribute and a creation link to the
 * span opened before it and to `external`. Inside each it annotates the span, adds an event and links to every span
 * opened before it and to `external`, then runs its children. The span `hand` is ended by the program, after its
 * children, and then given an attribute, an event and a link, which come after its end. With `root`, the root's parent
 * is that span. It ends with `value`; `held` gives the span Effect held for each index, once it has run.
 */
export const traced = <A>(
  shape: Tree,
  external: Tracer.ExternalSpan,
  root: Option.Option<Tracer.AnySpan>,
  value: A,
): {
  readonly program: Effect.Effect<A>;
  readonly held: () => ReadonlyMap<number, Tracer.Span>;
} => {
  const opened: Array<Tracer.AnySpan> = [];
  const held = new Map<number, Tracer.Span>();

  const node = (index: number): Effect.Effect<void> =>
    Effect.suspend(() => {
      const earlier = opened.slice();
      const previous = earlier.at(-1);

      const links: ReadonlyArray<Tracer.SpanLink> = [
        ...(previous === undefined ? [] : [{ span: previous, attributes: { kind: "creation" } }]),
        { span: external, attributes: { kind: "creation" } },
      ];

      return Effect.gen(function* () {
        const span = yield* Effect.orDie(Effect.currentSpan);

        opened.push(span);
        held.set(index, span);
        yield* Effect.annotateCurrentSpan(`b${index}`, index);
        yield* Effect.sync(() => span.event(`e${index}`, 0n));
        yield* Effect.sync(() =>
          span.addLinks(
            [...earlier, external].map((each) => ({ span: each, attributes: { kind: "added" } })),
          ),
        );

        for (const child of at(shape.nodes, index).children) {
          yield* node(child);
        }

        if (index === shape.hand) {
          yield* Effect.sync(() => {
            span.end(0n, Exit.void);
            span.attribute("late", index);
            span.event("late", 0n);
            span.addLinks([{ span: external, attributes: { kind: "late" } }]);
          });
        }
      }).pipe(
        Effect.withSpan(
          at(shape.nodes, index).name,
          { attributes: { [`a${index}`]: index }, links },
          { captureStackTrace: false },
        ),
      );
    });

  const program = Option.match(root, {
    onNone: () => node(0),
    onSome: (parent) => Effect.withParentSpan(node(0), parent),
  });

  return { program: Effect.as(program, value), held: () => held };
};
